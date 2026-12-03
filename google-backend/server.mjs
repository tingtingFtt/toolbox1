import { createServer } from 'node:http';
import { createGoogleAuthHandler } from './handler.mjs';
const server = createServer(createGoogleAuthHandler());
server.requestTimeout = 30000;
server.listen(Number(process.env.PORT) || 3001, '0.0.0.0', () => console.log('Google 授权服务已启动'));
