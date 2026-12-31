import { Router } from 'express';
import {
    createListing,
    deleteListing,
    getSellerListing,
    getSellerListings,
    setListingPause,
    updateListing,
} from '../controllers/listing.controller.ts';
import { requireApprovedSeller } from '../middleware/require-user.ts';

export const sellerRouter = Router();
sellerRouter.use(requireApprovedSeller);
sellerRouter.get('/listings', getSellerListings);
sellerRouter.post('/listings', createListing);
sellerRouter.get('/listings/:id', getSellerListing);
sellerRouter.put('/listings/:id', updateListing);
sellerRouter.patch('/listings/:id/pause', setListingPause);
sellerRouter.delete('/listings/:id', deleteListing);
