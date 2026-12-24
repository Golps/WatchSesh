let film: Promise<Blob> | undefined;

/** One download of the homepage's film excerpt, shared by the screens and the demo. */
export function loadFilm(url: string): Promise<Blob> {
  film ??= fetch(url, { signal: AbortSignal.timeout(60_000) }).then((response) => {
    if (!response.ok) throw new Error('The film excerpt did not load.');
    return response.blob();
  });
  return film;
}
