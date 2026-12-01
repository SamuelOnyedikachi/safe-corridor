import fs from "node:fs";
if (fs.existsSync(".env.test")) process.loadEnvFile(".env.test");
else if (fs.existsSync(".env")) process.loadEnvFile(".env");
