/** The first message a failed request carries, for showing it beside the field it is about. */
export default function errorText(error, fallback = null) {
    if (!error) return fallback;
    if (typeof error === 'string') return error;
    const errors = error.errors ?? error.payload?.errors ?? error.responseJSON?.errors;
    if (Array.isArray(errors) && errors.length) {
        const first = errors[0];
        return typeof first === 'string' ? first : (first?.detail ?? first?.title ?? fallback);
    }
    if (errors && typeof errors === 'object') {
        const first = Object.values(errors).flat()[0];
        if (first) return String(first);
    }
    return error.error ?? error.message ?? fallback;
}
