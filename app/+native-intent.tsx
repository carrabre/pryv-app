export function redirectSystemPath(options: { path: string }) {
	console.log("redirectSystemPath", options);
	
	// Allow wallet callbacks to pass through
	if (options.path.includes('wallet-callback') || options.path.includes('walletId')) {
		return options.path;
	}
	
	// redirect all other system links to the root path
	return "/";
}
