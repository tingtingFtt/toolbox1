import type { Request, Response, NextFunction } from 'express';
export function createGoogleAuthHandler(options?: { env?: NodeJS.ProcessEnv; passthrough?: boolean }): (req: Request, res: Response, next?: NextFunction) => Promise<void>;
