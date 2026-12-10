// Start the E3 HTTP server.   npm start      (PORT defaults to 8081; E2 uses 8080)
import { createE3Server } from "./app.js";

const port = Number(process.env.PORT ?? 8081);
const maxBodyBytes = Number(process.env.MAX_BODY_MB ?? 50) * 1024 * 1024;

const server = createE3Server({ maxBodyBytes });
server.listen(port, () =>
  console.log(`E3 listening on http://localhost:${port}`),
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
