import { createRouter } from './router.js';
import { registerAuthRoutes } from './routes/auth.js';

const router = createRouter();
registerAuthRoutes(router);

export default {
  fetch(request, env) {
    return router.handle(request, env, (req) => env.ASSETS.fetch(req));
  },
};
