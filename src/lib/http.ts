// Errors and redirects as exceptions, thrown by a page's reads and answered in server.ts.
export class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export class Redirect extends Error {
	location: string;
	constructor(location: string) {
		super(`Moved to ${location}`);
		this.location = location;
	}
}

export function error(status: number, message: string): never {
	throw new HttpError(status, message);
}

export const isHttpError = (e: unknown): e is HttpError => e instanceof HttpError;
