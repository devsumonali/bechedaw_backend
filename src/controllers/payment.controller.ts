import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { getMongoDatabase } from "../config/database.ts";

const frontend = () => process.env.FRONTEND_ORIGIN || "http://localhost:3000";
const paymentGateway = () => process.env.SSLCOMMERZ_IS_SANDBOX === "false" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
const safeFail = (response: Response, error: unknown, message: string) => { console.error(message, error); return response.status(500).json({ success: false, message: "The payment request could not be completed." }); };

export async function startPayment(request: Request, response: Response) {
  try {
    const user = response.locals.user as { _id: string; name?: string; email?: string; phone?: string };
    const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim(); const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD?.trim();
    if (!storeId || !storePassword) return response.status(503).json({ success: false, message: "Payment is not configured yet. Add the SSLCommerz store credentials to the backend environment." });
    const database = await getMongoDatabase(); if (!database) return response.status(503).json({ success: false, message: "The marketplace database is not connected." });
    const orderId = String(request.body?.orderId ?? "").trim();
    const order = await database.collection<any>("orders").findOne({ _id: orderId, buyerId: user._id, paymentStatus: "unpaid" });
    if (!order) return response.status(404).json({ success: false, message: "An unpaid order for this account was not found." });
    await database.collection<any>("payments").updateMany({ orderId, status: "pending", createdAt: { $lt: new Date(Date.now() - 20 * 60 * 1000) } }, { $set: { status: "expired", updatedAt: new Date() } });
    const activePayment = await database.collection<any>("payments").findOne({ orderId, status: "pending" });
    if (activePayment) return response.status(409).json({ success: false, message: "A payment session is already open for this order. Finish it or wait 20 minutes before retrying." });
    const listing = await database.collection<any>("listings").findOne({ _id: order.listingId, reservedOrderId: order._id });
    if (!listing) return response.status(409).json({ success: false, message: "This listing reservation has expired. Start checkout again." });
    const transactionId = randomUUID(); const now = new Date();
    const payment = { _id: randomUUID(), orderId, userId: user._id, transactionId, amount: Number(order.amount), currency: "BDT", status: "pending", createdAt: now, updatedAt: now };
    await database.collection<any>("payments").insertOne(payment);
    const form = new URLSearchParams({ store_id: storeId, store_passwd: storePassword, total_amount: String(payment.amount), currency: "BDT", tran_id: transactionId, success_url: `${process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || 4000}`}/api/payments/sslcommerz/success`, fail_url: `${process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || 4000}`}/api/payments/sslcommerz/fail`, cancel_url: `${process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || 4000}`}/api/payments/sslcommerz/cancel`, ipn_url: `${process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || 4000}`}/api/payments/sslcommerz/ipn`, cus_name: String(user.name || "Bechedaw Buyer"), cus_email: String(user.email || "buyer@example.com"), cus_phone: String(user.phone || "01700000000"), cus_add1: String(order.shippingAddress).slice(0, 200), cus_city: "Dhaka", cus_country: "Bangladesh", shipping_method: "NO", product_name: String(listing.title || "Marketplace item").slice(0, 200), product_category: String(listing.category || "Marketplace"), product_profile: "general", num_of_item: "1", value_a: orderId });
    const gatewayResponse = await fetch(`${paymentGateway()}/gwprocess/v4/api.php`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form });
    const result = await gatewayResponse.json() as { status?: string; GatewayPageURL?: string; failedreason?: string };
    if (!gatewayResponse.ok || result.status !== "SUCCESS" || !result.GatewayPageURL) { await database.collection<any>("payments").updateOne({ transactionId, status: "pending" }, { $set: { status: "failed", failureReason: result.failedreason || "Gateway session could not be created", updatedAt: new Date() } }); return response.status(502).json({ success: false, message: "SSLCommerz could not open a payment session. Please try again." }); }
    return response.status(201).json({ success: true, data: { orderId, transactionId, redirectUrl: result.GatewayPageURL } });
  } catch (error) { return safeFail(response, error, "Unable to start payment"); }
}

async function validatePayment(request: Request, response: Response, nextStatus: "success" | "fail" | "cancel", isIpn = false) {
  try {
    const transactionId = String(request.body?.tran_id ?? request.query.tran_id ?? "").trim(); const database = await getMongoDatabase();
    if (!database) return response.redirect(303, `${frontend()}/checkout/result?status=unavailable`);
    const payment = await database.collection<any>("payments").findOne({ transactionId });
    if (!payment) return response.redirect(303, `${frontend()}/checkout/result?status=invalid`);
    if (nextStatus !== "success") {
      await database.collection<any>("payments").updateOne({ transactionId, status: "pending" }, { $set: { status: nextStatus === "fail" ? "failed" : "cancelled", updatedAt: new Date() } });
      await database.collection<any>("orders").updateOne({ _id: payment.orderId, paymentStatus: "unpaid" }, { $set: { status: nextStatus === "fail" ? "payment_failed" : "cancelled", paymentStatus: nextStatus === "fail" ? "failed" : "cancelled", updatedAt: new Date() } });
      await database.collection<any>("listings").updateOne({ reservedOrderId: payment.orderId }, { $unset: { reservedOrderId: "" } });
      return response.redirect(303, `${frontend()}/checkout/result?status=${nextStatus}`);
    }
    const storeId = process.env.SSLCOMMERZ_STORE_ID?.trim(); const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD?.trim();
    if (!storeId || !storePassword) return response.redirect(303, `${frontend()}/checkout/result?status=unavailable`);
    const valId = String(request.body?.val_id ?? request.query.val_id ?? "");
    if (!valId) return response.redirect(303, `${frontend()}/checkout/result?status=invalid`);
    const url = new URL(`${paymentGateway()}/validator/api/validationserverAPI.php`); url.search = new URLSearchParams({ val_id: valId, store_id: storeId, store_passwd: storePassword, format: "json" }).toString();
    const validationResponse = await fetch(url); const validation = await validationResponse.json() as { status?: string; tran_id?: string; amount?: string; currency?: string };
    const valid = validationResponse.ok && ["VALID", "VALIDATED"].includes(String(validation.status)) && validation.tran_id === transactionId && Number(validation.amount) === Number(payment.amount) && validation.currency === "BDT";
    if (!valid) { await database.collection<any>("payments").updateOne({ transactionId, status: "pending" }, { $set: { status: "failed", failureReason: "Gateway validation failed", updatedAt: new Date() } }); return response.redirect(303, `${frontend()}/checkout/result?status=invalid`); }
    const paid = await database.collection<any>("payments").updateOne({ transactionId, status: "pending", amount: Number(validation.amount) }, { $set: { status: "paid", settlementStatus: "held", valId, validatedAt: new Date(), updatedAt: new Date() } });
    if (paid.modifiedCount) {
      const order = await database.collection<any>("orders").findOneAndUpdate({ _id: payment.orderId, paymentStatus: "unpaid" }, { $set: { status: "confirmed", paymentStatus: "paid", paidAt: new Date(), updatedAt: new Date() } }, { returnDocument: "after" });
      if (order) { await database.collection<any>("listings").updateOne({ _id: order.listingId, reservedOrderId: payment.orderId }, { $set: { status: "sold", soldAt: new Date() }, $unset: { reservedOrderId: "" } }); await database.collection<any>("notifications").insertMany([{ _id: randomUUID(), userId: order.buyerId, title: "Payment confirmed", message: "Your payment was confirmed. The seller will prepare your order.", createdAt: new Date(), read: false }, { _id: randomUUID(), userId: order.sellerId, title: "New paid order", message: "A buyer has paid for your listing. You can prepare the shipment.", createdAt: new Date(), read: false }]); }
    }
    if (isIpn) return response.status(200).json({ received: true, status: "success" });
    return response.redirect(303, `${frontend()}/checkout/result?status=success&order=${encodeURIComponent(payment.orderId)}`);
  } catch (error) { console.error("Payment callback validation failed", error); return response.redirect(303, `${frontend()}/checkout/result?status=error`); }
}

export const paymentSuccess = (request: Request, response: Response) => validatePayment(request, response, "success");
export const paymentFail = (request: Request, response: Response) => validatePayment(request, response, "fail");
export const paymentCancel = (request: Request, response: Response) => validatePayment(request, response, "cancel");
export async function paymentIpn(request: Request, response: Response) { try { await validatePayment(request, response, "success", true); if (!response.headersSent) response.status(204).end(); } catch (error) { return safeFail(response, error, "Payment IPN failed"); } }
