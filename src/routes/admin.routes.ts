import { Router } from 'express';
import {
    deleteCategory,
    deleteReview,
    getAdminDashboard,
    getAdminResource,
    moderateListing,
    promoteUserToSeller,
    reviewSellerApplication,
    saveCategory,
    setUserBan,
} from '../controllers/admin.controller.ts';
import { requireAdmin } from '../middleware/require-admin.ts';

export const adminRouter = Router();

adminRouter.use(requireAdmin);
adminRouter.get('/dashboard', getAdminDashboard);
adminRouter.patch('/users/:id/ban', setUserBan);
adminRouter.patch('/users/:id/role', promoteUserToSeller);
adminRouter.patch('/applications/:id/review', reviewSellerApplication);
adminRouter.patch('/listings/:id/moderate', moderateListing);
adminRouter.post('/categories', saveCategory);
adminRouter.put('/categories/:id', saveCategory);
adminRouter.delete('/categories/:id', deleteCategory);
adminRouter.delete('/reviews/:id', deleteReview);
adminRouter.get('/:resource', getAdminResource);
