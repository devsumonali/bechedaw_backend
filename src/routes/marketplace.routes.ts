import { Router } from 'express';
import { requireApprovedSeller, requireRoles, requireUser } from '../middleware/require-user.ts';
import {
    addWishlist,
    createListing,
    createOrder,
    createReview,
    deleteListing,
    getBuyerDashboard,
    getCategories,
    getListingDetails,
    getListings,
    getMyReviews,
    getNotifications,
    markNotificationsRead,
    getOrders,
    getProfile,
    getSellerApplication,
    getSellerDashboard,
    getSellerListings,
    getWishlist,
    removeWishlist,
    submitSellerApplication,
    updateListing,
    updateOrderStatus,
    updateProfile,
} from '../controllers/marketplace.controller.ts';

export const marketplaceRouter = Router();

marketplaceRouter.get('/categories', getCategories);
marketplaceRouter.get('/listings', getListings);
marketplaceRouter.get('/listings/:id', getListingDetails);

marketplaceRouter.get('/dashboard/profile', requireUser, getProfile);
marketplaceRouter.patch('/dashboard/profile', requireUser, updateProfile);
marketplaceRouter.get('/dashboard/notifications', requireUser, getNotifications);
marketplaceRouter.patch('/dashboard/notifications/read', requireUser, markNotificationsRead);
marketplaceRouter.get('/dashboard/buyer', requireRoles('buyer', 'seller'), getBuyerDashboard);
marketplaceRouter.get('/dashboard/seller', requireApprovedSeller, getSellerDashboard);

marketplaceRouter.get('/dashboard/wishlist', requireRoles('buyer', 'seller'), getWishlist);
marketplaceRouter.put('/dashboard/wishlist/:id', requireRoles('buyer', 'seller'), addWishlist);
marketplaceRouter.delete(
    '/dashboard/wishlist/:id',
    requireRoles('buyer', 'seller'),
    removeWishlist,
);

marketplaceRouter.get('/dashboard/orders', requireRoles('buyer', 'seller'), getOrders);
marketplaceRouter.get('/dashboard/reviews', requireRoles('buyer', 'seller'), getMyReviews);
marketplaceRouter.post('/dashboard/orders', requireRoles('buyer', 'seller'), createOrder);
marketplaceRouter.patch('/dashboard/orders/:id/ship', requireApprovedSeller, updateOrderStatus);
marketplaceRouter.patch(
    '/dashboard/orders/:id/deliver',
    requireRoles('buyer', 'seller'),
    updateOrderStatus,
);
marketplaceRouter.post(
    '/dashboard/orders/:id/reviews',
    requireRoles('buyer', 'seller'),
    createReview,
);

marketplaceRouter.get('/dashboard/seller/listings', requireApprovedSeller, getSellerListings);
marketplaceRouter.post('/dashboard/seller/listings', requireApprovedSeller, createListing);
marketplaceRouter.patch('/dashboard/seller/listings/:id', requireApprovedSeller, updateListing);
marketplaceRouter.delete('/dashboard/seller/listings/:id', requireApprovedSeller, deleteListing);

marketplaceRouter.get(
    '/seller-applications/me',
    requireRoles('buyer', 'seller'),
    getSellerApplication,
);
marketplaceRouter.post(
    '/seller-applications',
    requireRoles('buyer', 'seller'),
    submitSellerApplication,
);
