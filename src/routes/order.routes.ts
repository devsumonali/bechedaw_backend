import { Router } from 'express';
import {
    askForRefund,
    cancelOrder,
    createOrder,
    createReview,
    deliverOrder,
    downloadReceipt,
    getOrder,
    getOrders,
    getPayments,
    shipOrder,
    updateReview,
} from '../controllers/order.controller.ts';
import {
    openCallback,
    paymentCancel,
    paymentFail,
    paymentIpn,
    paymentSuccess,
    startPayment,
} from '../controllers/payment.controller.ts';
import { requireMember } from '../middleware/require-user.ts';

export const orderRouter = Router();
orderRouter.get('/orders', requireMember, getOrders);
orderRouter.post('/orders', requireMember, createOrder);
orderRouter.get('/orders/:id', requireMember, getOrder);
orderRouter.get('/orders/:id/receipt', requireMember, downloadReceipt);
orderRouter.patch('/orders/:id/ship', requireMember, shipOrder);
orderRouter.patch('/orders/:id/deliver', requireMember, deliverOrder);
orderRouter.patch('/orders/:id/cancel', requireMember, cancelOrder);
orderRouter.post('/orders/:id/refund', requireMember, askForRefund);
orderRouter.post('/orders/:id/review', requireMember, createReview);
orderRouter.patch('/reviews/:id', requireMember, updateReview);

orderRouter.get('/payments', requireMember, getPayments);
orderRouter.post('/payments', requireMember, startPayment);
// SSLCommerz calls these. Each one is checked against the gateway before anything changes.
orderRouter.post('/payments/sslcommerz/success', paymentSuccess);
orderRouter.post('/payments/sslcommerz/fail', paymentFail);
orderRouter.post('/payments/sslcommerz/cancel', paymentCancel);
orderRouter.post('/payments/sslcommerz/ipn', paymentIpn);
orderRouter.get('/payments/sslcommerz/{*splat}', openCallback);
