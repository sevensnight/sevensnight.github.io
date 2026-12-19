export interface PasswordProtectionProps {
	encryptedContent: string;
	hint?: string;
}

export interface EncryptorProps {
	passwordEnv?: string;
	hint?: string;
}
