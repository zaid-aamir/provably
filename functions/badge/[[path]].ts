/** Pages Function for /badge and everything under it. The code lives in src/worker (see pages.ts). */
import type { Env } from '../../src/worker/env';
import { handlePages } from '../../src/worker/pages';

export const onRequest: PagesFunction<Env> = (context) => handlePages(context);
