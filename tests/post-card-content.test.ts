import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { registerHooks } from "node:module";

// The plain Node runner does not load Astro aliases or the site language configuration.
const translations = registerHooks({
	resolve(specifier, context, next) {
		const mocks = {
			"@/i18n/i18nKey": "export default {postEncryptedMessage: 'postEncryptedMessage'}",
			"@/i18n/translation": "export const i18n = key => key",
		};
		if (Object.hasOwn(mocks, specifier)) {
			return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[specifier]) };
		}
		return next(specifier, context);
	},
});
const { getPostHomeContent, getPostPublicDescription } = await import("../src/utils/post-card-content.ts");
translations.deregister();
const ENCRYPTED_POST_HOME_CONTENT = "postEncryptedMessage";

describe("getPostHomeContent", () => {
	it("hides private summaries and excerpts without a plaintext password field", () => {
		const data = { encrypted: true, description: "private summary" };
		assert.equal(getPostHomeContent(data, "private excerpt"), ENCRYPTED_POST_HOME_CONTENT);
		assert.equal(getPostPublicDescription(data), ENCRYPTED_POST_HOME_CONTENT);
		assert.equal(getPostHomeContent({ encrypted: true, hideHomeContent: false }, "private"),
			ENCRYPTED_POST_HOME_CONTENT);
	});

	it("hides post content by default when a password is set", () => {
		const content = getPostHomeContent(
			{
				description: "private summary",
				password: "secret",
			},
			"private excerpt",
		);

		assert.equal(content, ENCRYPTED_POST_HOME_CONTENT);
	});

	it("shows content for password protected posts when hiding is disabled", () => {
		const content = getPostHomeContent(
			{
				description: "public summary",
				hideHomeContent: false,
				password: "secret",
			},
			"public excerpt",
		);

		assert.equal(content, "public summary");
	});

	it("shows content by default when no password is set", () => {
		const content = getPostHomeContent(
			{
				description: "",
			},
			"plain excerpt",
		);

		assert.equal(content, "plain excerpt");
	});

	it("hides content when hiding is explicitly enabled without a password", () => {
		const content = getPostHomeContent(
			{
				description: "hidden summary",
				hideHomeContent: true,
			},
			"hidden excerpt",
		);

		assert.equal(content, ENCRYPTED_POST_HOME_CONTENT);
	});
});

describe("getPostPublicDescription", () => {
	it("hides public descriptions by default when a password is set", () => {
		const description = getPostPublicDescription(
			{
				description: "private summary",
				password: "secret",
			},
			"fallback title",
		);

		assert.equal(description, ENCRYPTED_POST_HOME_CONTENT);
	});

	it("hides public descriptions when hiding is explicitly enabled", () => {
		const description = getPostPublicDescription(
			{
				description: "hidden summary",
				hideHomeContent: true,
			},
			"fallback title",
		);

		assert.equal(description, ENCRYPTED_POST_HOME_CONTENT);
	});

	it("keeps normal fallback behavior when hiding is disabled", () => {
		const description = getPostPublicDescription(
			{
				description: "",
				hideHomeContent: false,
				password: "secret",
			},
			"fallback title",
		);

		assert.equal(description, "fallback title");
	});
});
