import express from "express";
import helmet from "helmet";
import swagger from "swagger-ui-express";
import { secure } from "./config/settings.js";
import { specification } from "./docs/openapi.js";
import api from "./routes/index.js";
import { handleError } from "./middleware/errors.js";
const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY_HOPS === "1") app.set("trust proxy", 1);
app.use(
  helmet({
    strictTransportSecurity: secure ? undefined : false,
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: secure ? [] : null,
        frameAncestors: ["'self'"],
        objectSrc: ["'self'"],
      },
    },
    frameguard: { action: "sameorigin" },
  }),
);
app.get("/", (req, res) => res.redirect("/api-docs/"));
app.get("/openapi.json", (req, res) => res.json(specification()));
app.use(
  "/api-docs",
  swagger.serve,
  swagger.setup(null, {
    customSiteTitle: "Ayudravya API",
    swaggerOptions: {
      url: "/openapi.json",
      validatorUrl: null,
      filter: true,
      docExpansion: "list",
      persistAuthorization: false,
    },
  }),
);

app.use("/api", api);
app.use(handleError);
export default app;
