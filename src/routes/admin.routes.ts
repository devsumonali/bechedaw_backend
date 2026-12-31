import { Router } from 'express';
import * as admin from '../controllers/admin.controller.ts';
import { requireRoles } from '../middleware/require-user.ts';

export const adminRouter = Router();
adminRouter.use(requireRoles('admin'));
adminRouter.get('/dashboard', admin.getAdminDashboard);
adminRouter.get('/counts', admin.getAdminCounts);

adminRouter.get('/users', admin.listUsers);
adminRouter.get('/users/:id', admin.getUser);
adminRouter.patch('/users/:id/ban', admin.setUserBan);
adminRouter.patch('/users/:id/promote', admin.promoteUserToSeller);
adminRouter.patch('/sellers/:id/suspend', admin.setSellerSuspension);

adminRouter.get('/applications', admin.listApplications);
adminRouter.get('/applications/:id', admin.getApplication);
adminRouter.patch('/applications/:id', admin.reviewSellerApplication);

adminRouter.get('/listings', admin.listListings);
adminRouter.get('/listings/:id', admin.getListing);
adminRouter.patch('/listings/:id/moderate', admin.moderateListing);
adminRouter.patch('/listings/:id/feature', admin.featureListing);
adminRouter.delete('/listings/:id', admin.removeListing);

adminRouter.get('/categories', admin.listCategories);
adminRouter.post('/categories', admin.saveCategory);
adminRouter.get('/categories/:id', admin.getCategory);
adminRouter.put('/categories/:id', admin.saveCategory);
adminRouter.delete('/categories/:id', admin.deleteCategory);

adminRouter.get('/orders', admin.listOrders);
adminRouter.get('/orders/:id', admin.getAdminOrder);
adminRouter.post('/orders/:id/refund', admin.refundOrder);
adminRouter.post('/orders/:id/payout', admin.releasePayout);

adminRouter.get('/transactions', admin.listTransactions);
adminRouter.get('/reviews', admin.listReviews);
adminRouter.delete('/reviews/:id', admin.deleteReview);
