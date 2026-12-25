import { Router } from 'express';
import { assignRegistrationRole } from '../controllers/auth.controller.ts';

export const authRouter = Router();

authRouter.post('/register-role', assignRegistrationRole);
