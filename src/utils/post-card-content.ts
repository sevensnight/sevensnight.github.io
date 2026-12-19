import I18nKey from "@/i18n/i18nKey";
import { i18n } from "@/i18n/translation";

export interface PostHomeContentData {
	description?: string;
	hideHomeContent?: boolean;
	encrypted?: boolean;
	password?: string | null;
}

function hasPassword(password?: string | null): boolean {
	return typeof password === "string" && password.length > 0;
}

export function shouldHidePostHomeContent(data: PostHomeContentData): boolean {
	return data.hideHomeContent ?? (data.encrypted === true || hasPassword(data.password));
}

export function getPostHomeContent(
	data: PostHomeContentData,
	excerpt: string,
): string {
	return getPostPublicDescription(data, excerpt);
}

export function getPostPublicDescription(
	data: PostHomeContentData,
	fallback = "",
): string {
	if (shouldHidePostHomeContent(data)) {
		return i18n(I18nKey.postEncryptedMessage);
	}

	// A public summary may be explicitly allowed, never a private body excerpt.
	return data.description || (data.encrypted ? i18n(I18nKey.postEncryptedMessage) : fallback);
}
