import { createApp } from './app';
import { env } from './config/env';

createApp().listen(env.PORT, '0.0.0.0', () => {
  console.log(`NPCMS backend listening on 0.0.0.0:${env.PORT} (${env.NODE_ENV})`);
});
