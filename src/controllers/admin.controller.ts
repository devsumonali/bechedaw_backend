import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import type { Document } from "mongodb";
import { getMongoDatabase } from "../config/database.ts";

const resourceMap: Record<string, string> = { users: "users", sellers: "users", applications: "sellerApplications", listings: "listings", categories: "categories", orders: "orders", transactions: "payments", reviews: "reviews" };
const str = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max);

export async function getAdminDashboard(_request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    const [totalUsers, totalSellers, totalListings, totalOrders, totalRevenue, pendingSellers, pendingListings, monthlyOrders, monthlyListings, recentUsers] = await Promise.all([
      database.collection<any>("users").countDocuments({ role: { $ne: "admin" } }),
      database.collection<any>("users").countDocuments({ role: "seller" }),
      database.collection<any>("listings").countDocuments(),
      database.collection<any>("orders").countDocuments(),
      database.collection<any>("payments").aggregate([{ $match: { status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).next(),
      database.collection<any>("sellerApplications").countDocuments({ status: "pending" }),
      database.collection<any>("listings").countDocuments({ status: "pending" }),
      database.collection<any>("orders").aggregate([{ $match: { createdAt: { $gte: new Date(Date.now() - 183 * 86400000) } } }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } }, total: { $sum: 1 }, revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]).toArray(),
      database.collection<any>("listings").aggregate([{ $match: { createdAt: { $gte: new Date(Date.now() - 183 * 86400000) } } }, { $group: { _id: { year: { $year: "$createdAt" }, month: { $month: "$createdAt" } }, total: { $sum: 1 } } }, { $sort: { "_id.year": 1, "_id.month": 1 } }]).toArray(),
      database.collection<any>("users").find({}, { projection: { name: 1, email: 1, role: 1, sellerStatus: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(6).toArray(),
    ]);
    const statusCounts = await database.collection<any>("listings").aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray();
    response.json({ success: true, data: { counts: { users: totalUsers, sellers: totalSellers, listings: totalListings, orders: totalOrders, categories: await database.collection<any>("categories").countDocuments(), transactions: await database.collection<any>("payments").countDocuments(), reviews: await database.collection<any>("reviews").countDocuments(), revenue: totalRevenue?.total ?? 0 }, pendingSellers, pendingListings, recentUsers, monthlyOrders, monthlyListings, statusCounts } });
  } catch (error) {
    console.error("Unable to load admin dashboard", error);
    response.status(500).json({ success: false, message: "Unable to load the admin dashboard." });
  }
}

export async function getAdminResource(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    const resource = String(request.params.resource);
    const collectionName = resourceMap[resource];
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (!collectionName) return response.status(404).json({ success: false, message: "Admin section not found." });
    const query = str(request.query.q ?? request.query.search ?? request.query.keywords, 100);
    const filter: Document = resource === "sellers" ? { role: "seller" } : {};
    const status = str(request.query.status, 30).toLowerCase();
    if (status && resource === "users") {
      if (status === "banned") filter.isBanned = true;
      if (status === "active") filter.isBanned = { $ne: true };
    } else if (status && resource === "sellers") filter.sellerStatus = status;
    else if (status && resource === "categories") {
      if (status === "active") filter.isActive = true;
      if (status === "inactive") filter.isActive = false;
    } else if (status && ["applications", "listings", "orders", "transactions"].includes(resource)) filter.status = status;
    if (resource === "users" && request.query.role) filter.role = str(request.query.role, 30);
    if (resource === "users" && request.query.banned === "true") filter.isBanned = true;
    if (resource === "users" && request.query.banned === "false") filter.isBanned = { $ne: true };
    const searchFields: Record<string, string[]> = {
      users: ["name", "email"], sellers: ["name", "email", "businessName"],
      applications: ["businessName", "businessDescription", "userName", "email"],
      listings: ["title", "description", "location"], categories: ["name", "description"],
      orders: ["listingTitle", "buyerName", "sellerName", "shippingAddress"],
      transactions: ["transactionId", "orderId", "userName", "email"],
      reviews: ["reviewerName", "comment", "listingTitle"],
    };
    if (query && searchFields[resource]) {
      const regex = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = searchFields[resource].map((field) => ({ [field]: { $regex: regex, $options: "i" } }));
    }
    const page = Math.max(1, Math.floor(Number(request.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(request.query.limit) || 100)));
    const total = await database.collection<any>(collectionName).countDocuments(filter);
    const sort = str(request.query.sort, 20);
    const data = await database.collection<any>(collectionName).find(filter)
      .sort(sort === "oldest" ? { createdAt: 1 } : { createdAt: -1 })
      .skip((page - 1) * limit).limit(limit).toArray();
    response.json({ success: true, data, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) {
    console.error("Unable to load admin records", error);
    response.status(500).json({ success: false, message: "Unable to load this admin section." });
  }
}

export async function setUserBan(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const userId = str(request.params.id); const isBanned = request.body?.isBanned === true;
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (!userId) return response.status(400).json({ success: false, message: "A user ID is required." });
    const result = await database.collection<any>("users").updateOne({ _id: userId, role: { $ne: "admin" } }, { $set: { isBanned, updatedAt: new Date() } });
    if (!result.matchedCount) return response.status(404).json({ success: false, message: "User not found or cannot be changed." });
    response.json({ success: true, isBanned });
  } catch (error) { console.error("Unable to update user ban", error); response.status(500).json({ success: false, message: "Unable to update user status." }); }
}

export async function promoteUserToSeller(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const userId = str(request.params.id);
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    const result = await database.collection<any>("users").updateOne({ _id: userId, role: "buyer", isBanned: { $ne: true } }, { $set: { role: "seller", sellerStatus: "approved", updatedAt: new Date() } });
    if (!result.matchedCount) return response.status(404).json({ success: false, message: "An active buyer account was not found." });
    response.json({ success: true, role: "seller", sellerStatus: "approved" });
  } catch (error) { console.error("Unable to promote seller", error); response.status(500).json({ success: false, message: "Unable to promote this account." }); }
}

export async function reviewSellerApplication(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const applicationId = str(request.params.id); const status = request.body?.status;
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (status !== "approved" && status !== "rejected") return response.status(400).json({ success: false, message: "Choose approved or rejected." });
    const application = await database.collection<any>("sellerApplications").findOne({ _id: applicationId, status: "pending" });
    if (!application) return response.status(404).json({ success: false, message: "Pending application not found." });
    const admin = response.locals.user as { _id: string };
    const now = new Date();
    await database.collection<any>("sellerApplications").updateOne({ _id: applicationId, status: "pending" }, { $set: { status, reviewedBy: admin._id, reviewedAt: now } });
    await database.collection<any>("users").updateOne({ _id: application.userId }, { $set: { role: status === "approved" ? "seller" : "buyer", sellerStatus: status, businessName: application.businessName, businessDescription: application.businessDescription, payoutMethod: application.payoutMethod, updatedAt: now } });
    await database.collection<any>("notifications").insertOne({ _id: randomUUID(), userId: application.userId, type: "seller_application", title: status === "approved" ? "Seller application approved" : "Seller application update", message: status === "approved" ? "Your seller account is approved. You can now manage listings." : "Your application was not approved. Update your details and apply again.", createdAt: now, read: false });
    response.json({ success: true, status });
  } catch (error) { console.error("Unable to review seller application", error); response.status(500).json({ success: false, message: "Unable to review this application." }); }
}

export async function moderateListing(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const listingId = str(request.params.id); const status = request.body?.status;
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (!["approved", "rejected", "removed"].includes(status)) return response.status(400).json({ success: false, message: "Choose an allowed listing status." });
    const listing = await database.collection<any>("listings").findOne({ _id: listingId });
    if (!listing) return response.status(404).json({ success: false, message: "Listing not found." });
    const isFeatured = typeof request.body?.isFeatured === "boolean" ? request.body.isFeatured : listing.isFeatured ?? false;
    await database.collection<any>("listings").updateOne({ _id: listingId }, { $set: { status, isFeatured, reviewedAt: new Date(), updatedAt: new Date() } });
    await database.collection<any>("notifications").insertOne({ _id: randomUUID(), userId: listing.sellerId, type: "listing_moderation", title: `Listing ${status}`, message: `${listing.title ?? "Your listing"} was ${status} by the admin team.`, createdAt: new Date(), read: false });
    response.json({ success: true, status, isFeatured });
  } catch (error) { console.error("Unable to moderate listing", error); response.status(500).json({ success: false, message: "Unable to update listing moderation." }); }
}

export async function saveCategory(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const id = str(request.params.id); const name = str(request.body?.name, 80); const description = str(request.body?.description, 500); const image = str(request.body?.image, 1000);
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    if (name.length < 2) return response.status(400).json({ success: false, message: "Category name must contain at least two characters." });
    const duplicate = await database.collection<any>("categories").findOne({ name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" }, ...(id ? { _id: { $ne: id } } : {}) });
    if (duplicate) return response.status(409).json({ success: false, message: "That category already exists." });
    const category = { name, description, image, isActive: request.body?.isActive !== false, updatedAt: new Date() };
    if (id) { const result = await database.collection<any>("categories").updateOne({ _id: id }, { $set: category }); if (!result.matchedCount) return response.status(404).json({ success: false, message: "Category not found." }); response.json({ success: true, data: await database.collection<any>("categories").findOne({ _id: id }) }); }
    else { const data = { _id: randomUUID(), ...category, createdAt: new Date() }; await database.collection<any>("categories").insertOne(data); response.status(201).json({ success: true, data }); }
  } catch (error) { console.error("Unable to save category", error); response.status(500).json({ success: false, message: "Unable to save category." }); }
}

export async function deleteCategory(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase(); const id = str(request.params.id);
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    const attached = await database.collection<any>("listings").countDocuments({ categoryId: id });
    if (attached) return response.status(409).json({ success: false, message: "This category has listings. Deactivate it instead of deleting it." });
    const result = await database.collection<any>("categories").deleteOne({ _id: id });
    if (!result.deletedCount) return response.status(404).json({ success: false, message: "Category not found." });
    response.json({ success: true, deleted: true });
  } catch (error) { console.error("Unable to delete category", error); response.status(500).json({ success: false, message: "Unable to delete category." }); }
}

export async function deleteReview(request: Request, response: Response) {
  try {
    const database = await getMongoDatabase();
    if (!database) return response.status(503).json({ success: false, message: "MongoDB is not configured." });
    const result = await database.collection<any>("reviews").deleteOne({ _id: str(request.params.id) });
    if (!result.deletedCount) return response.status(404).json({ success: false, message: "Review not found." });
    response.json({ success: true, deleted: true });
  } catch (error) { console.error("Unable to delete review", error); response.status(500).json({ success: false, message: "Unable to remove review." }); }
}
