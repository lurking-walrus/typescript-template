import { defineEmailSuite } from "@kornorg/email/testing";
import { vi } from "vitest";
import { makeMailer } from "@/lib/email";

// The suite passes its own settings to the factory, so none are needed to load it.
vi.hoisted(() => {
	process.env.SKIP_ENV_VALIDATION = "1";
});

defineEmailSuite({ createMailer: makeMailer });
