/**
 * Stands in for Amazon SES when the suite runs against a production build
 * (playwright.config.ts starts it and points the AWS SDK here), so nothing is
 * sent and a test can follow an emailed link.
 */
import { createServer } from "node:http";

const sent: { to: string; text: string }[] = [];

createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", "http://localhost");
	response.setHeader("content-type", "application/json");
	if (request.method !== "POST") {
		const to = url.searchParams.get("to");
		response.end(JSON.stringify(sent.filter((m) => m.to === to).map((m) => m.text)));
		return;
	}
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk);
	// SES v2 SendEmail.
	const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
	const text: string = body.Content.Simple.Body.Text.Data;
	for (const to of body.Destination.ToAddresses) sent.push({ to, text });
	response.end(JSON.stringify({ MessageId: `e2e-${sent.length}` }));
}).listen(Number(process.argv[2]), "127.0.0.1");
