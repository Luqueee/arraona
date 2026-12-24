import { z } from "zod";

export const socialName = z.string().trim().min(1).max(24);
export const socialText = z.string().trim().min(1).max(200);
export const socialId = z.string().min(1).max(64);
export type SocialPlayer = { id: string; name: string };
export type SocialMessage = { id: string; name: string; text: string };
export type SocialInvite = { id: string; name: string };
export type SocialChallenge = { opponent: SocialPlayer; mine: number; theirs: number; endsAt: number };
