<script lang="ts">
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { onMount } from "svelte";
import { unlockInTab } from "./post-session";
import { showUnlockedContent } from "./show-unlocked-content";

const { hint = "" } = $props();

let errorMessage = $state("");
let isLoading = $state(false);
let password = $state("");
let form: HTMLFormElement;

async function unlock(value?: string) {
	if (isLoading) return;
	const gate = form.closest<HTMLElement>("#password-protection");
	const payload = gate?.dataset.postPayload;
	const target = document.getElementById("decrypted-content");
	if (!gate || !payload || !target) return;
	let storage: Storage | undefined;
	try { storage = window.sessionStorage; } catch { /* Storage disabled. */ }
	errorMessage = "";
	isLoading = true;
	try {
		const html = await unlockInTab(payload, location.pathname, storage, value);
		// Navigation can detach the original form while Web Crypto is working.
		if (html === undefined || !gate.isConnected || !target.isConnected) return;
		password = "";
		showUnlockedContent(gate, target, html);
	} catch {
		errorMessage = i18n(I18nKey.passwordIncorrect);
	} finally {
		isLoading = false;
	}
}

function handleSubmit(e: Event) {
	e.preventDefault();
	if (password.trim()) void unlock(password);
}

onMount(() => { void unlock(); });
</script>

<div class="password-protection">
	<div class="password-container">
		<div class="lock-icon">
			<svg
				width="48"
				height="48"
				viewBox="0 0 24 24"
				fill="none"
				xmlns="http://www.w3.org/2000/svg"
				class="w-20 h-20"
			>
				<path
					d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zM9 6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9V6z"
					fill="currentColor"
				></path>
			</svg>
		</div>

		<h2>{i18n(I18nKey.passwordProtected)}</h2>
		<p class="description">{i18n(I18nKey.passwordProtectedDescription)}</p>

		{#if hint}
			<p class="hint-text">{i18n(I18nKey.passwordHint)}: {hint}</p>
		{/if}

		<form class="password-form" bind:this={form} onsubmit={handleSubmit}>
			<input
				type="password"
				id="password-input"
				placeholder={i18n(I18nKey.passwordPlaceholder)}
				class="password-input"
				bind:value={password}
				disabled={isLoading}
				autocomplete="off"
			/>
			<button
				id="unlock-btn"
				class="unlock-button"
				type="submit"
				disabled={isLoading}
			>
				{isLoading
					? i18n(I18nKey.passwordUnlocking)
					: i18n(I18nKey.passwordUnlock)}
			</button>
		</form>

		{#if errorMessage}
			<p class="error-message" role="alert">{errorMessage}</p>
		{/if}
	</div>
</div>

<style>
	.password-protection {
		display: flex;
		justify-content: center;
		padding: 4rem 1rem;
	}

	.password-container {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		max-width: 25rem;
		width: 100%;
		padding: 2rem;
		text-align: center;
	}

	.lock-icon {
		color: var(--primary);
	}

	.lock-icon svg {
		width: 5rem;
		height: 5rem;
	}

	.password-container h2 {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 700;
		color: rgba(0, 0, 0, 0.8);
	}

	:global(.dark) .password-container h2 {
		color: rgba(255, 255, 255, 0.8);
	}

	.description {
		margin: 0;
		font-size: 0.875rem;
		color: rgba(0, 0, 0, 0.4);
	}

	:global(.dark) .description {
		color: rgba(255, 255, 255, 0.4);
	}

	.hint-text {
		margin: 0;
		font-size: 0.75rem;
		color: rgba(0, 0, 0, 0.5);
	}

	:global(.dark) .hint-text {
		color: rgba(255, 255, 255, 0.5);
	}

	.password-form {
		width: 100%;
		margin-top: 0.5rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.password-input {
		width: 100%;
		padding: 0.5rem 0.75rem;
		border-radius: 0.5rem;
		font-size: 0.875rem;
		background: rgba(0, 0, 0, 0.05);
		border: none;
		color: rgba(0, 0, 0, 0.8);
		outline: none;
	}

	:global(.dark) .password-input {
		background: rgba(255, 255, 255, 0.1);
		color: rgba(255, 255, 255, 0.8);
	}

	.password-input::placeholder {
		color: rgba(0, 0, 0, 0.25);
	}

	:global(.dark) .password-input::placeholder {
		color: rgba(255, 255, 255, 0.25);
	}

	.password-input:focus {
		background: rgba(0, 0, 0, 0.08);
	}

	:global(.dark) .password-input:focus {
		background: rgba(255, 255, 255, 0.15);
	}

	.unlock-button {
		width: 100%;
		padding: 0.5rem 1rem;
		border-radius: 0.5rem;
		font-size: 0.875rem;
		font-weight: 500;
		background: var(--primary);
		color: white;
		border: none;
		cursor: pointer;
		transition:
			opacity 0.2s,
			transform 0.1s;
	}

	:global(.dark) .unlock-button {
		color: rgba(0, 0, 0, 0.7);
	}

	.unlock-button:hover:not(:disabled) {
		opacity: 0.85;
	}

	.unlock-button:active:not(:disabled) {
		transform: scale(0.98);
	}

	.unlock-button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.error-message {
		margin: 0;
		font-size: 0.75rem;
		color: #ef4444;
	}

	:global(.dark) .error-message {
		color: #f87171;
	}

	@media (width < 768px) {
		.password-protection {
			padding: 2rem 1rem;
		}

		.password-container {
			padding: 1.5rem;
		}
	}
</style>
