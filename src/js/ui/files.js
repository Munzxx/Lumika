/**
 * Offers a text file to the person. Inside Claude's artifact viewer the `downloads` capability is used;
 * anywhere else (standalone page) a normal browser download is started.
 * @returns {Promise<'saved'|'declined'|'failed'>}
 */
export async function saveFile(filename, text, mime) {
  try {
    const claude = globalThis.claude;
    if (claude?.use) {
      const downloads = await claude.use('downloads');
      if (downloads) {
        await downloads.save({ filename, data: text });
        return 'saved';
      }
    }
  } catch (error) {
    if (error?.code === 'declined') return 'declined';
  }
  return downloadBlob(filename, new Blob([text], { type: mime }));
}

/** Starts a normal browser download of a blob. */
function downloadBlob(filename, blob) {
  try {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return 'saved';
  } catch {
    return 'failed';
  }
}

/**
 * Like saveFile, for a binary file such as a PDF. Inside the artifact viewer it is offered as a blob; where that is
 * not accepted, or anywhere else, it is a normal browser download.
 * @returns {Promise<'saved'|'declined'|'failed'>}
 */
export async function saveBytes(filename, bytes, mime) {
  const blob = new Blob([bytes], { type: mime });
  try {
    const claude = globalThis.claude;
    if (claude?.use) {
      const downloads = await claude.use('downloads');
      if (downloads) {
        await downloads.save({ filename, data: blob });
        return 'saved';
      }
    }
  } catch (error) {
    if (error?.code === 'declined') return 'declined';
  }
  return downloadBlob(filename, blob);
}
