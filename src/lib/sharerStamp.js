// The stamp a landing Library record keeps (who its bytes came from). A LEAF of its own, so the boot's
// share paths (assetShare, sessionVolumes) load it without shareDownload's download rules, which load
// with the Explorer. shareDownload re-exports it.

/**
 * The stamp a landing record keeps: the participant the bytes came from and the roster name it had
 * then, whatever a shared row claims.
 * @param {any} senderId the participant the bytes came from @param {any} [senderName] its roster name
 * @returns {{id: string, name: string} | null}
 */
export function sharerStamp(senderId, senderName) {
	const id = String(senderId ?? '').slice(0, 128);
	if (!id) return null;
	return { id, name: String(senderName ?? '').slice(0, 80) };
}
