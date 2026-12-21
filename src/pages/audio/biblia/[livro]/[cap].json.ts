// Bíblia narrada: ver src/lib/audio-biblia.ts
import type { APIRoute } from 'astro';
import { servirAudio } from '../../../../lib/audio-biblia';

export const prerender = false;
export const GET: APIRoute = (ctx) => servirAudio(ctx, 'json');
