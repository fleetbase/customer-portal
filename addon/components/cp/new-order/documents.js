import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { arrayFor, valueFor } from '../../../utils/model-access';

/** The kinds of file the order form has always taken. */
export const ACCEPTED_FILE_TYPES = [
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/pdf',
    'application/x-pdf',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'video/mp4',
    'video/quicktime',
    'video/x-msvideo',
    'video/x-flv',
    'video/x-ms-wmv',
    'audio/mpeg',
    'application/zip',
    'application/x-tar',
];

/**
 * Labels, packing slips and photos for the order. Each file uploads as soon as it is
 * picked, with its progress; a kind of file the courier cannot take says so in its row.
 */
export default class CpNewOrderDocumentsComponent extends Component {
    @service fetch;
    @service notifications;
    @service intl;
    @service customerPortalOrderCreation;

    @tracked uploading = [];
    @tracked rejected = [];

    get files() {
        return arrayFor(this.customerPortalOrderCreation.draft?.files);
    }

    get rows() {
        return [
            ...this.files.map((file) => ({
                kind: 'file',
                file,
                name: valueFor(file, 'original_filename') ?? valueFor(file, 'name') ?? valueFor(file, 'public_id'),
                detail: size(valueFor(file, 'file_size')) ?? this.intl.t('cp.new-order.docs.added'),
                removable: true,
            })),
            ...this.uploading.map((file) => ({
                kind: 'uploading',
                file,
                name: file.name,
                detail: this.intl.t('cp.new-order.docs.uploading', { percent: Math.round(file.progress ?? 0) }),
                removable: false,
            })),
            ...this.rejected.map((file) => ({ kind: 'rejected', file, name: file.name, detail: this.intl.t('cp.new-order.docs.unsupported'), rejected: true, removable: true })),
        ];
    }

    @task *queueFile(file) {
        if (!['queued', 'failed', 'timed_out', 'aborted'].includes(file.state)) {
            return;
        }
        if (file.type && !ACCEPTED_FILE_TYPES.includes(file.type)) {
            this.rejected = [...this.rejected, file];
            file.queue?.remove?.(file);
            return;
        }

        this.uploading = [...this.uploading, file];
        try {
            yield this.fetch.uploadFile.perform(
                file,
                { path: 'uploads/customer-portal/order-files', type: 'order_file' },
                (uploadedFile) => {
                    this.customerPortalOrderCreation.setField('files', [...this.files, uploadedFile]);
                    this.uploading = this.uploading.filter((queued) => queued !== file);
                },
                () => {
                    this.uploading = this.uploading.filter((queued) => queued !== file);
                    file.queue?.remove?.(file);
                }
            );
        } catch (error) {
            this.uploading = this.uploading.filter((queued) => queued !== file);
            this.notifications.serverError(error);
        }
    }

    @action remove(row) {
        if (row.kind === 'rejected') {
            this.rejected = this.rejected.filter((file) => file !== row.file);
            return;
        }
        this.customerPortalOrderCreation.setField(
            'files',
            this.files.filter((file) => file !== row.file)
        );
        if (typeof row.file?.destroyRecord === 'function') {
            row.file.destroyRecord().catch(() => {});
        }
    }
}

function size(bytes) {
    const value = Number(bytes);
    if (!value) return null;
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
}
