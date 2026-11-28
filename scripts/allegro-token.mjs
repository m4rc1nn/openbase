#!/usr/bin/env node
import http from "node:http";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

const rl = createInterface({ input, output });

try {
  const envAnswer = (
    await rl.question("Environment (production/sandbox) [production]: ")
  )
    .trim()
    .toLowerCase();
  const isSandbox = envAnswer === "sandbox" || envAnswer === "s";
  const authBaseUrl = isSandbox
    ? "https://allegro.pl.allegrosandbox.pl"
    : "https://allegro.pl";

  const clientId = (await rl.question("Allegro Client ID: ")).trim();
  const clientSecret = (await rl.question("Allegro Client Secret: ")).trim();
  const redirectUriInput = (
    await rl.question("Redirect URI [http://localhost:3456/callback]: ")
  ).trim();
  const redirectUri = redirectUriInput || "http://localhost:3456/callback";

  if (!clientId || !clientSecret) {
    console.error("Both Client ID and Client Secret are required.");
    process.exit(1);
  }

  const parsedRedirect = new URL(redirectUri);
  const port = Number(parsedRedirect.port || 3456);
  const callbackPath = parsedRedirect.pathname || "/callback";

  const code = await new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", `http://localhost:${port}`);
      if (reqUrl.pathname !== callbackPath) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const authCode = reqUrl.searchParams.get("code");
      const authError = reqUrl.searchParams.get("error");

      if (authError || !authCode) {
        res.writeHead(400, { "content-type": "text/plain" });
        res.end(`Authorization failed: ${authError ?? "missing code"}`);
        server.close();
        reject(new Error(authError ?? "Missing authorization code"));
        return;
      }

      res.writeHead(200, { "content-type": "text/plain" });
      res.end(
        "Authorization received! You can close this tab and return to the terminal.",
      );
      server.close();
      resolve(authCode);
    });

    server.listen(port, () => {
      const authorizeUrl = `${authBaseUrl}/auth/oauth/authorize?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}`;
      console.log(
        "\nMake sure this Redirect URI is added in your Allegro app:",
      );
      console.log(`  ${redirectUri}\n`);
      console.log("Open this URL in your browser and approve access:");
      console.log(`  ${authorizeUrl}\n`);
      console.log("Waiting for callback...");
    });

    server.on("error", reject);
  });

  const basicAuth =
    "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const tokenRes = await fetch(
    `${authBaseUrl}/auth/oauth/token?grant_type=authorization_code&code=${encodeURIComponent(code)}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    {
      method: "POST",
      headers: { Authorization: basicAuth },
    },
  );

  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    console.error("\nAllegro token exchange failed:", tokenData);
    process.exit(1);
  }

  console.log("\nSuccess! Copy this Access Token into OpenBase:\n");
  console.log(tokenData.access_token);
  if (tokenData.refresh_token) {
    console.log("\nRefresh Token (store securely for automatic renewal):\n");
    console.log(tokenData.refresh_token);
  }
  console.log(`\n(Expires in ${tokenData.expires_in}s)`);
} finally {
  rl.close();
}
