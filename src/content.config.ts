import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

import { postGlob } from "./loaders/post-loader";

const postsCollection = defineCollection({
	loader: postGlob({ pattern: "**/*.{md,mdx}", base: "./src/content/posts" }),
	schema: z.object({
		title: z.string(),
		published: z.date(),
		updated: z.date().optional(),
		draft: z.boolean().optional().default(false),
		description: z.string().optional().default(""),
		image: z.string().optional().default(""),
		tags: z.array(z.string()).optional().default([]),
		category: z.string().optional().nullable().default(""),
		series: z.string().trim().optional(),
		seriesOrder: z.number().int().positive().optional(),
		lang: z.string().optional().default(""),
		pinned: z.boolean().optional().default(false),
		comment: z.boolean().optional().default(true),
		priority: z.number().optional(),
		author: z.string().optional().default(""),
		sourceLink: z.string().optional().default(""),
		licenseName: z.string().optional().default(""),
		licenseUrl: z.string().optional().default(""),

		/* Page encryption fields */
		encrypted: z.boolean().optional().default(false),
		// The collection can be serialized. It must never contain the password.
		password: z.never().optional(),
		passwordEnv: z.string().regex(/^POST_PASSWORD_[A-Z0-9_]+$/).optional(),
		passwordHint: z.string().optional().default(""),
		hideHomeContent: z.boolean().optional(),

		/* Posts alias */
		alias: z.string().optional(),

		/* Custom permalink - 自定义固定链接，优先级高于 alias */
		permalink: z.string().optional(),

		/* For internal use */
		prevTitle: z.string().default(""),
		prevUrl: z.string().default(""),
		nextTitle: z.string().default(""),
		nextUrl: z.string().default(""),
		_publishedDateOnly: z.boolean(),
		_updatedDateOnly: z.boolean(),
	}).refine((post) => post.encrypted === Boolean(post.passwordEnv), {
		message: "Encrypted posts require encrypted: true and a POST_PASSWORD_ variable name in passwordEnv.",
	}),
});
const specCollection = defineCollection({
	loader: glob({ pattern: "**/*.{md,mdx}", base: "./src/content/spec" }),
	schema: z.object({}),
});
export const collections = {
	posts: postsCollection,
	spec: specCollection,
};
