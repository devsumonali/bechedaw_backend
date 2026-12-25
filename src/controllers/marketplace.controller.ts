import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { Document } from "mongodb";
import { getMongoDatabase } from "../config/database.ts";

type User = { _id: string; id?: string; role?: string | null; sellerStatus?: string | null; name?: string; email?: string; image?: string | null; phone?: string; address?: unknown; isBanned?: boolean; businessName?: string; businessDescription?: string };
type Listing = Document & { _id: string; title?: string; name?: string; description?: string; images?: string[]; image?: string; price?: number; condition?: string; location?: string; categoryId?: string; category?: string; sellerId?: string; status?: string; views?: number; isFeatured?: boolean; createdAt?: Date };
const currentUser = (response: Response) => response.locals.user as User;
const text = (value: unknown, max = 2000) => String(value ?? "").trim().slice(0, max);
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const listingStatuses = ["active", "approved"];

function fail(response: Response, error: unknown, message: string) {
  console.error(message, error);
  return response.status(500).json({ success: false, message: "Something went wrong while processing this request." });
}

export async function getCategories(_request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    if (!database) return response.json({ success: true, data: [] });
    const data = await database.collection<any>("categories").aggregate([
      { $match: { isActive: { $ne: false } } },
      { $lookup: { from: "listings", let: { categoryId: "$_id" }, pipeline: [{ $match: { $expr: { $eq: ["$categoryId", "$$categoryId"] }, status: { $in: listingStatuses } } }, { $count: "count" }], as: "countResult" } },
      { $project: { name: 1, description: 1, image: 1, count: { $ifNull: [{ $first: "$countResult.count" }, 0] } } },
      { $sort: { name: 1 } },
    ]).toArray();
    response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load categories"); }
}

export async function getListings(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    const page = Math.max(1, Number(request.query.page) || 1);
    const limit = Math.min(48, Math.max(1, Number(request.query.limit) || 12));
    const filter: Document = { status: { $in: listingStatuses } };
    const query = text(request.query.q ?? request.query.search, 120);
    if (query) { const rx = { $regex: escapeRegex(query), $options: "i" }; filter.$or = [{ title: rx }, { description: rx }, { location: rx }]; }
    const minText = text(request.query.minPrice, 20); const maxText = text(request.query.maxPrice, 20);
    const minPrice = minText ? Number(minText) : Number.NaN; const maxPrice = maxText ? Number(maxText) : Number.NaN;
    if (Number.isFinite(minPrice) || Number.isFinite(maxPrice)) filter.price = { ...(Number.isFinite(minPrice) ? { $gte: minPrice } : {}), ...(Number.isFinite(maxPrice) ? { $lte: maxPrice } : {}) };
    const condition = text(request.query.condition, 40); if (condition && condition !== "all") filter.condition = condition;
    const location = text(request.query.location, 80); if (location) filter.location = { $regex: escapeRegex(location), $options: "i" };
    const category = text(request.query.category, 100);
    if (category) {
      const categoryDoc = database ? await database.collection<any>("categories").findOne({ $or: [{ _id: category }, { name: { $regex: `^${escapeRegex(category)}$`, $options: "i" } }] }) : null;
      if (categoryDoc) filter.categoryId = categoryDoc._id;
      else filter.categoryId = category;
    }
    const sortKey = text(request.query.sort, 30);
    const sort: Document = sortKey === "price-low" ? { price: 1, createdAt: -1 } : sortKey === "price-high" ? { price: -1, createdAt: -1 } : sortKey === "popular" ? { views: -1, createdAt: -1 } : { createdAt: -1 };
    if (!database) return response.json({ success: true, data: [], pagination: { page, limit, total: 0, pages: 0 } });
    const collection = database.collection<any>("listings");
    const [data, total] = await Promise.all([collection.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(), collection.countDocuments(filter)]);
    response.json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return fail(response, error, "Unable to search listings"); }
}

export async function getListingDetails(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const id = text(request.params.id, 100);
    const listing = await database.collection<any>("listings").findOneAndUpdate({ _id: id, status: { $in: listingStatuses } }, { $inc: { views: 1 } }, { returnDocument: "after" });
    if (!listing) return response.status(404).json({ success: false, message: "This listing is unavailable." });
    const [seller, category, reviews, related] = await Promise.all([
      database.collection<any>("users").findOne({ _id: listing.sellerId }, { projection: { name: 1, image: 1, businessName: 1, sellerStatus: 1, city: 1, location: 1 } }),
      database.collection<any>("categories").findOne({ _id: listing.categoryId }),
      database.collection<any>("reviews").find({ sellerId: listing.sellerId }).sort({ createdAt: -1 }).limit(5).toArray(),
      database.collection<any>("listings").find({ _id: { $ne: id }, categoryId: listing.categoryId, status: { $in: listingStatuses } }).sort({ isFeatured: -1, createdAt: -1 }).limit(4).toArray(),
    ]);
    const reviewStats = await database.collection<any>("reviews").aggregate([{ $match: { sellerId: listing.sellerId } }, { $group: { _id: null, average: { $avg: "$rating" }, count: { $sum: 1 } } }]).next();
    response.json({ success: true, data: { listing, seller, category, reviews, related, sellerRating: reviewStats?.average ?? 0, sellerReviewCount: reviewStats?.count ?? 0 } });
  } catch (error) { return fail(response, error, "Unable to load listing details"); }
}

export async function getBuyerDashboard(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const [orders, wishlistCount, recentReviews, orderStats] = await Promise.all([
      database.collection<any>("orders").find({ buyerId: user._id }).sort({ createdAt: -1 }).limit(5).toArray(),
      database.collection<any>("users").findOne({ _id: user._id }, { projection: { wishlist: 1 } }),
      database.collection<any>("reviews").find({ reviewerId: user._id }).sort({ createdAt: -1 }).limit(3).toArray(),
      database.collection<any>("orders").aggregate([{ $match: { buyerId: user._id, paymentStatus: "paid" } }, { $group: { _id: null, count: { $sum: 1 }, spent: { $sum: "$amount" } } }]).next(),
    ]);
    response.json({ success: true, data: { totalOrders: orderStats?.count ?? 0, totalSpent: orderStats?.spent ?? 0, wishlistCount: Array.isArray(wishlistCount?.wishlist) ? wishlistCount.wishlist.length : 0, recentOrders: orders, recentReviews } });
  } catch (error) { return fail(response, error, "Unable to load buyer dashboard"); }
}

export async function getSellerDashboard(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const [listingStats, orderStats, pendingShipments, monthlySales, recentOrders] = await Promise.all([
      database.collection<any>("listings").aggregate([{ $match: { sellerId: user._id } }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
      database.collection<any>("orders").aggregate([{ $match: { sellerId: user._id, paymentStatus: "paid" } }, { $group: { _id: null, count: { $sum: 1 }, revenue: { $sum: "$amount" } } }]).next(),
      database.collection<any>("orders").countDocuments({ sellerId: user._id, paymentStatus: "paid", status: { $in: ["confirmed", "pending"] } }),
      database.collection<any>("orders").aggregate([{ $match: { sellerId: user._id, paymentStatus: "paid", createdAt: { $gte: new Date(Date.now() - 183 * 86400000) } } }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } }, revenue: { $sum: "$amount" }, orders: { $sum: 1 } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]).toArray(),
      database.collection<any>("orders").find({ sellerId: user._id }).sort({ createdAt: -1 }).limit(5).toArray(),
    ]);
    const byStatus = Object.fromEntries(listingStats.map((row) => [String(row._id), row.count]));
    response.json({ success: true, data: { totalListings: listingStats.reduce((sum, row) => sum + row.count, 0), activeListings: byStatus.active ?? byStatus.approved ?? 0, pendingListings: byStatus.pending ?? 0, soldListings: byStatus.sold ?? 0, totalOrders: orderStats?.count ?? 0, totalRevenue: orderStats?.revenue ?? 0, pendingShipments, monthlySales, recentOrders } });
  } catch (error) { return fail(response, error, "Unable to load seller dashboard"); }
}

export async function getProfile(_request: Request, response: Response) {
  try { response.json({ success: true, data: currentUser(response) }); }
  catch (error) { return fail(response, error, "Unable to load profile"); }
}

export async function updateProfile(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const name = text(request.body?.name, 100); const phone = text(request.body?.phone, 40); const address = text(request.body?.address, 250);
    if (name.length < 2) return response.status(400).json({ success: false, message: "Name must contain at least two characters." });
    const image = request.body?.image === undefined ? undefined : text(request.body.image, 2_100_000);
    if (image && !/^data:image\/(png|jpe?g|webp);base64,/i.test(image)) return response.status(400).json({ success: false, message: "Profile image must be a PNG, JPEG, or WebP image." });
    const update: Document = { name, phone, address, updatedAt: new Date() };
    if (image !== undefined) update.image = image || null;
    if (user.role === "seller") { update.businessName = text(request.body?.businessName, 120); update.businessDescription = text(request.body?.businessDescription, 1200); }
    await database.collection<any>("users").updateOne({ _id: user._id }, { $set: update });
    response.json({ success: true, message: "Profile updated.", data: { ...user, ...update } });
  } catch (error) { return fail(response, error, "Unable to update profile"); }
}

export async function getWishlist(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const profile = await database.collection<any>("users").findOne({ _id: user._id }, { projection: { wishlist: 1 } });
    const ids = Array.isArray(profile?.wishlist) ? profile.wishlist.map(String) : [];
    const data = ids.length ? await database.collection<any>("listings").find({ _id: { $in: ids } }).toArray() : [];
    response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load wishlist"); }
}

export async function addWishlist(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const listingId = text(request.params.id, 100);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const listing = await database.collection<any>("listings").findOne({ _id: listingId, status: { $in: listingStatuses } });
    if (!listing) return response.status(404).json({ success: false, message: "Listing not found." });
    await database.collection<any>("users").updateOne({ _id: user._id }, { $addToSet: { wishlist: listingId } });
    response.json({ success: true, saved: true });
  } catch (error) { return fail(response, error, "Unable to save listing"); }
}

export async function removeWishlist(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    await database.collection<any>("users").updateOne({ _id: user._id }, { $pull: { wishlist: text(request.params.id, 100) } } as never);
    response.json({ success: true, saved: false });
  } catch (error) { return fail(response, error, "Unable to remove saved listing"); }
}

export async function getOrders(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const mode = request.query.mode === "sales" ? "sales" : request.query.mode === "purchases" ? "purchases" : "buyer";
    const query = mode === "sales" ? { sellerId: user._id } : { buyerId: user._id };
    const data = await database.collection<any>("orders").aggregate([
      { $match: query },
      { $sort: { createdAt: -1 } },
      { $limit: 100 },
      { $lookup: { from: "listings", let: { listingId: "$listingId" }, pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$listingId"] } } }, { $project: { title: 1, name: 1, images: 1, image: 1 } }], as: "listing" } },
      { $lookup: { from: "users", let: { buyerId: "$buyerId" }, pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$buyerId"] } } }, { $project: { name: 1 } }], as: "buyer" } },
      { $lookup: { from: "users", let: { sellerId: "$sellerId" }, pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$sellerId"] } } }, { $project: { name: 1 } }], as: "seller" } },
      { $lookup: { from: "reviews", localField: "_id", foreignField: "orderId", as: "orderReview" } },
      { $addFields: { listingTitle: { $ifNull: [{ $first: "$listing.title" }, { $first: "$listing.name" }] }, listingImage: { $ifNull: [{ $first: "$listing.images.0" }, { $first: "$listing.image" }] }, buyerName: { $first: "$buyer.name" }, sellerName: { $first: "$seller.name" }, reviewSubmitted: { $gt: [{ $size: "$orderReview" }, 0] } } },
      { $project: { listing: 0, buyer: 0, seller: 0, orderReview: 0 } },
    ]).toArray();
    response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load orders"); }
}

export async function createOrder(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const listingId = text(request.body?.listingId, 100);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const listing = await database.collection<any>("listings").findOne({ _id: listingId, status: { $in: listingStatuses } });
    if (!listing) return response.status(404).json({ success: false, message: "This listing is no longer available." });
    if (listing.sellerId === user._id) return response.status(400).json({ success: false, message: "You cannot buy your own listing." });
    if (listing.reservedOrderId) {
      const oldOrder = await database.collection<any>("orders").findOne({ _id: listing.reservedOrderId });
      const isStale = !oldOrder || oldOrder.paymentStatus !== "unpaid" || !oldOrder.createdAt || new Date(oldOrder.createdAt).getTime() < Date.now() - 20 * 60 * 1000;
      if (!isStale) return response.status(409).json({ success: false, message: "This listing is already in another buyer’s checkout. Try again shortly." });
      if (oldOrder?.paymentStatus === "unpaid") {
        await database.collection<any>("orders").updateOne({ _id: oldOrder._id, paymentStatus: "unpaid" }, { $set: { status: "cancelled", paymentStatus: "expired", updatedAt: new Date() } });
        await database.collection<any>("payments").updateMany({ orderId: oldOrder._id, status: "pending" }, { $set: { status: "expired", updatedAt: new Date() } });
      }
      await database.collection<any>("listings").updateOne({ _id: listingId, reservedOrderId: listing.reservedOrderId }, { $unset: { reservedOrderId: "" } });
    }
    const shippingAddress = text(request.body?.shippingAddress, 500);
    if (shippingAddress.length < 10) return response.status(400).json({ success: false, message: "Enter a complete delivery address." });
    const orderId = randomUUID(); const now = new Date();
    const reserved = await database.collection<any>("listings").findOneAndUpdate({ _id: listingId, status: { $in: listingStatuses }, reservedOrderId: { $exists: false } }, { $set: { reservedOrderId: orderId } }, { returnDocument: "after" });
    if (!reserved) return response.status(409).json({ success: false, message: "This listing is already being checked out." });
    const order = { _id: orderId, buyerId: user._id, sellerId: listing.sellerId, listingId, amount: Number(listing.price), status: "pending", paymentStatus: "unpaid", shippingAddress, createdAt: now, updatedAt: now };
    try { await database.collection<any>("orders").insertOne(order); }
    catch (error) { await database.collection<any>("listings").updateOne({ _id: listingId, reservedOrderId: orderId }, { $unset: { reservedOrderId: "" } }); throw error; }
    response.status(201).json({ success: true, data: order });
  } catch (error) { return fail(response, error, "Unable to create order"); }
}

export async function updateOrderStatus(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const id = text(request.params.id, 100); const nextStatus = text(request.body?.status, 30);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const order = await database.collection<any>("orders").findOne({ _id: id });
    if (!order) return response.status(404).json({ success: false, message: "Order not found." });
    if (request.path.endsWith("/deliver")) {
      if (order.buyerId !== user._id || order.status !== "shipped") return response.status(403).json({ success: false, message: "Only the buyer can confirm delivery after shipment." });
      await database.collection<any>("orders").updateOne({ _id: id, status: "shipped" }, { $set: { status: "delivered", deliveredAt: new Date(), updatedAt: new Date() } });
      await database.collection<any>("payments").updateOne({ orderId: id, status: "paid" }, { $set: { settlementStatus: "ready_for_payout", deliveredAt: new Date(), updatedAt: new Date() } });
      await database.collection<any>("notifications").insertOne({ _id: randomUUID(), userId: order.sellerId, type: "order_delivered", title: "Order delivery confirmed", message: "The buyer confirmed delivery. This order is ready for settlement.", createdAt: new Date(), read: false });
      return response.json({ success: true, status: "delivered" });
    }
    if (order.sellerId !== user._id || order.paymentStatus !== "paid" || !["confirmed", "pending"].includes(String(order.status))) return response.status(403).json({ success: false, message: "This order cannot be shipped by this account." });
    if (nextStatus !== "shipped") return response.status(400).json({ success: false, message: "Seller can mark a paid order as shipped." });
    await database.collection<any>("orders").updateOne({ _id: id, status: order.status }, { $set: { status: "shipped", shippedAt: new Date(), updatedAt: new Date() } });
    await database.collection<any>("notifications").insertOne({ _id: randomUUID(), userId: order.buyerId, type: "order_shipped", title: "Your order has shipped", message: "The seller marked your paid order as shipped. Confirm delivery after it arrives.", createdAt: new Date(), read: false });
    response.json({ success: true, status: "shipped" });
  } catch (error) { return fail(response, error, "Unable to update order"); }
}

export async function createReview(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const orderId = text(request.params.id, 100);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const order = await database.collection<any>("orders").findOne({ _id: orderId, buyerId: user._id, status: "delivered", paymentStatus: "paid" });
    if (!order) return response.status(403).json({ success: false, message: "A review is available after a paid order is delivered." });
    const rating = Number(request.body?.rating); const comment = text(request.body?.comment, 2000);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || comment.length < 8) return response.status(400).json({ success: false, message: "Choose a rating from 1 to 5 and write at least 8 characters." });
    const exists = await database.collection<any>("reviews").findOne({ orderId });
    if (exists) return response.status(409).json({ success: false, message: "This order already has a review." });
    const review = { _id: randomUUID(), orderId, reviewerId: user._id, sellerId: order.sellerId, listingId: order.listingId, rating, comment, createdAt: new Date() };
    await database.collection<any>("reviews").insertOne(review);
    response.status(201).json({ success: true, data: review });
  } catch (error) { return fail(response, error, "Unable to submit review"); }
}

export async function getMyReviews(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const data = await database.collection<any>("reviews").aggregate([
      { $match: { reviewerId: user._id } },
      { $sort: { createdAt: -1 } },
      { $lookup: { from: "listings", localField: "listingId", foreignField: "_id", pipeline: [{ $project: { title: 1, name: 1 } }], as: "listing" } },
      { $addFields: { listingTitle: { $ifNull: [{ $first: "$listing.title" }, { $first: "$listing.name" }] } } },
      { $project: { listing: 0 } },
    ]).toArray();
    return response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load reviews"); }
}

export async function getSellerListings(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const data = await database.collection<any>("listings").find({ sellerId: user._id }).sort({ createdAt: -1 }).limit(100).toArray();
    response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load seller listings"); }
}

export async function createListing(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const title = text(request.body?.title, 150); const description = text(request.body?.description, 4000); const categoryId = text(request.body?.categoryId, 100); const location = text(request.body?.location, 120); const price = Number(request.body?.price); const condition = text(request.body?.condition, 30);
    const images = Array.isArray(request.body?.images) ? request.body.images.map((image: unknown) => text(image, 2_000_000)).filter(Boolean).slice(0, 8) : [];
    if (title.length < 5 || description.length < 20 || !location || !Number.isFinite(price) || price <= 0 || !["new", "like-new", "used", "refurbished"].includes(condition) || images.length === 0) return response.status(400).json({ success: false, message: "Enter a title, description, valid price, location, condition, and at least one image." });
    const category = await database.collection<any>("categories").findOne({ _id: categoryId, isActive: { $ne: false } });
    if (!category) return response.status(400).json({ success: false, message: "Choose an active category." });
    if (images.some((image: string) => !/^https?:\/\//i.test(image) && !/^data:image\/(png|jpe?g|webp);base64,/i.test(image))) return response.status(400).json({ success: false, message: "Listing images must be image URLs or PNG, JPEG, or WebP uploads." });
    const now = new Date(); const data = { _id: randomUUID(), title, description, images, price, condition, location, categoryId, sellerId: user._id, status: "pending", isFeatured: false, views: 0, createdAt: now, updatedAt: now };
    await database.collection<any>("listings").insertOne(data);
    response.status(201).json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to create listing"); }
}

export async function updateListing(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const id = text(request.params.id, 100);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const existing = await database.collection<any>("listings").findOne({ _id: id, sellerId: user._id });
    if (!existing) return response.status(404).json({ success: false, message: "Listing not found." });
    const hasOrders = await database.collection<any>("orders").countDocuments({ listingId: id, status: { $nin: ["cancelled", "refunded"] } });
    if (hasOrders) return response.status(409).json({ success: false, message: "Listings with active order history cannot be edited. Contact support if a correction is needed." });
    const changes: Document = { updatedAt: new Date(), status: "pending" };
    for (const key of ["title", "description", "location"] as const) if (request.body?.[key] !== undefined) changes[key] = text(request.body[key], key === "description" ? 4000 : 150);
    if (request.body?.price !== undefined) { const price = Number(request.body.price); if (!Number.isFinite(price) || price <= 0) return response.status(400).json({ success: false, message: "Price must be greater than zero." }); changes.price = price; }
    if (request.body?.condition !== undefined) { const condition = text(request.body.condition, 30); if (!["new", "like-new", "used", "refurbished"].includes(condition)) return response.status(400).json({ success: false, message: "Choose a valid item condition." }); changes.condition = condition; }
    if (request.body?.images !== undefined && Array.isArray(request.body.images)) changes.images = request.body.images.map((image: unknown) => text(image, 2_000_000)).slice(0, 8);
    await database.collection<any>("listings").updateOne({ _id: id, sellerId: user._id }, { $set: changes });
    response.json({ success: true, data: await database.collection<any>("listings").findOne({ _id: id }) });
  } catch (error) { return fail(response, error, "Unable to update listing"); }
}

export async function deleteListing(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase(); const id = text(request.params.id, 100);
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const listing = await database.collection<any>("listings").findOne({ _id: id, sellerId: user._id });
    if (!listing) return response.status(404).json({ success: false, message: "Listing not found." });
    const hasOrders = await database.collection<any>("orders").countDocuments({ listingId: id });
    if (hasOrders) await database.collection<any>("listings").updateOne({ _id: id }, { $set: { status: "removed", deletedAt: new Date() } });
    else await database.collection<any>("listings").deleteOne({ _id: id, sellerId: user._id });
    response.json({ success: true, deleted: true, archived: hasOrders > 0 });
  } catch (error) { return fail(response, error, "Unable to remove listing"); }
}

export async function getSellerApplication(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const data = await database.collection<any>("sellerApplications").find({ userId: user._id }).sort({ createdAt: -1 }).limit(1).next();
    response.json({ success: true, data, role: user.role, sellerStatus: user.sellerStatus });
  } catch (error) { return fail(response, error, "Unable to load seller application"); }
}

export async function submitSellerApplication(request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    if (user.role === "seller" && user.sellerStatus === "approved") return response.status(409).json({ success: false, message: "This account is already an approved seller." });
    const businessName = text(request.body?.businessName, 120); const businessDescription = text(request.body?.businessDescription, 1500); const payoutMethod = text(request.body?.payoutMethod, 120); const nidOrDocument = text(request.body?.nidOrDocument, 3_000_000);
    if (businessName.length < 2 || businessDescription.length < 30 || payoutMethod.length < 4 || !/^data:application\/(pdf)|^data:image\/(png|jpe?g|webp);base64,/i.test(nidOrDocument)) return response.status(400).json({ success: false, message: "Provide a store name, a 30-character description, a payout method, and a PDF or image identity document." });
    const existing = await database.collection<any>("sellerApplications").findOne({ userId: user._id, status: "pending" });
    if (existing) return response.status(409).json({ success: false, message: "You already have an application awaiting review." });
    const data = { _id: randomUUID(), userId: user._id, businessName, businessDescription, payoutMethod, nidOrDocument, status: "pending", createdAt: new Date() };
    await database.collection<any>("sellerApplications").insertOne(data);
    await database.collection<any>("users").updateOne({ _id: user._id }, { $set: { sellerStatus: "pending", updatedAt: new Date() } });
    response.status(201).json({ success: true, data: { ...data, nidOrDocument: undefined } });
  } catch (error) { return fail(response, error, "Unable to submit seller application"); }
}

export async function getNotifications(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const data = await database.collection<any>("notifications").find({ userId: user._id }).sort({ createdAt: -1 }).limit(30).toArray();
    response.json({ success: true, data });
  } catch (error) { return fail(response, error, "Unable to load notifications"); }
}

export async function markNotificationsRead(_request: Request, response: Response) {
  try {
    const user = currentUser(response); const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    await database.collection<any>("notifications").updateMany({ userId: user._id, read: { $ne: true } }, { $set: { read: true, readAt: new Date() } });
    return response.json({ success: true });
  } catch (error) { return fail(response, error, "Unable to mark notifications as read"); }
}
