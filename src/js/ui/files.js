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
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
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
