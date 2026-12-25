import { Router } from 'express';
import {
    paymentCancel,
    paymentFail,
    paymentIpn,
    paymentSuccess,
    startPayment,
} from '../controllers/payment.controller.ts';
import { requireRoles } from '../middleware/require-user.ts';

export const paymentRouter = Router();
paymentRouter.post('/payments', requireRoles('buyer', 'seller'), startPayment);
paymentRouter.post('/payments/sslcommerz/success', paymentSuccess);
paymentRouter.post('/payments/sslcommerz/fail', paymentFail);
paymentRouter.post('/payments/sslcommerz/cancel', paymentCancel);
paymentRouter.post('/payments/sslcommerz/ipn', paymentIpn);
