import { Router } from 'express';
import {
    addWishlist,
    getBuyerDashboard,
    getMyReviews,
    getNotifications,
    getProfile,
    getSellerApplication,
    getSellerDashboard,
    getWishlist,
    getWishlistIds,
    markNotificationsRead,
    removeWishlist,
    submitSellerApplication,
    updateProfile,
} from '../controllers/account.controller.ts';
import {
    requireApprovedSeller,
    requireMember,
    requireUser,
} from '../middleware/require-user.ts';

export const accountRouter = Router();
accountRouter.get('/profile', requireUser, getProfile);
accountRouter.put('/profile', requireUser, updateProfile);
accountRouter.get('/notifications', requireUser, getNotifications);
accountRouter.patch('/notifications/read', requireUser, markNotificationsRead);

accountRouter.get('/dashboard/user', requireMember, getBuyerDashboard);
accountRouter.get('/dashboard/seller', requireApprovedSeller, getSellerDashboard);
accountRouter.get('/wishlist', requireMember, getWishlist);
accountRouter.get('/wishlist/ids', requireMember, getWishlistIds);
accountRouter.put('/wishlist/:id', requireMember, addWishlist);
accountRouter.delete('/wishlist/:id', requireMember, removeWishlist);
accountRouter.get('/reviews/mine', requireMember, getMyReviews);
accountRouter.get('/seller-application', requireMember, getSellerApplication);
accountRouter.post('/seller-application', requireMember, submitSellerApplication);
