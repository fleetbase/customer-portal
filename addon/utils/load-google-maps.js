let loading = null;

/** The Google Maps JavaScript API (`google.maps`), loaded once for the page. */
export default function loadGoogleMaps(key) {
    if (globalThis.google?.maps?.importLibrary) {
        return Promise.resolve(globalThis.google.maps);
    }

    loading ??= new Promise((resolve, reject) => {
        const callback = '__customerPortalGoogleMaps';
        globalThis[callback] = () => {
            delete globalThis[callback];
            resolve(globalThis.google.maps);
        };
        const script = document.createElement('script');
        script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=${callback}&loading=async`;
        script.async = true;
        script.onerror = () => {
            loading = null;
            script.remove();
            reject(new Error('Google Maps could not be loaded.'));
        };
        document.head.appendChild(script);
    });

    return loading;
}
