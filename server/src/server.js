const app = require('./app');
const env = require('./config/env');

const server = app.listen(env.port, () => {
  console.log(`Ozoneline API listening on http://localhost:${env.port}`);
});

function shutdown(signal) {
  console.log(`${signal} received; closing HTTP server.`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
