import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { debug } from '@ember/debug';
import { task } from 'ember-concurrency';
import { arrayFor, identifierFor, valueFor } from '../../../utils/model-access';

export const ACCEPTED_FILE_TYPES = [
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/msword',
    'application/pdf',
    'application/x-pdf',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/heic',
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
 * An order's documents: download, delete (asks first) and add. Files upload to
 * storage first, then attach to the order; a file of a kind the portal does not
 * take stays in the list with a word on why.
 */
export default class CpOrdersDocumentsComponent extends Component {
    @service customerPortalOrderActions;
    @service customerPortalFormat;
    @service fetch;
    @service notifications;
    @service intl;

    @tracked files = arrayFor(valueFor(this.args.order, 'files'));
    @tracked uploadQueue = [];
    @tracked rejected = [];
    @tracked adding = false;
    @tracked deleting = null;

    acceptedFileTypes = ACCEPTED_FILE_TYPES;

    get accept() {
        return ACCEPTED_FILE_TYPES.join(',');
    }

    get rows() {
        return this.files.map((file) => {
            const name = valueFor(file, 'original_filename') ?? valueFor(file, 'name') ?? valueFor(file, 'filename') ?? this.intl.t('cp.orders.d.file');
            const type = String(valueFor(file, 'content_type') ?? valueFor(file, 'type') ?? '');
            const size = Number(valueFor(file, 'file_size') ?? valueFor(file, 'size') ?? 0);
            return {
                file,
                name,
                icon: type.startsWith('image') ? 'image' : type.startsWith('video') ? 'film' : 'file-lines',
                sub: [kind(name, type), size ? bytes(size) : null, this.customerPortalFormat.day(valueFor(file, 'created_at'))].filter(Boolean).join(', '),
            };
        });
    }

    syncOrder(order) {
        if (!order) return;
        this.files = arrayFor(valueFor(order, 'files'));
        this.args.onUpdate?.(order);
    }

    @action openAdd() {
        this.rejected = [];
        this.adding = true;
    }

    @action closeAdd() {
        this.adding = false;
    }

    @action askDelete(row) {
        this.deleting = row;
    }

    @action keep() {
        this.deleting = null;
    }

    @action removeRejected(entry) {
        this.rejected = this.rejected.filter((item) => item !== entry);
    }

    @action async download(file) {
        if (typeof file?.download === 'function') {
            try {
                await file.download();
            } catch (error) {
                this.notifications.serverError(error);
            }
            return;
        }
        const url = valueFor(file, 'url') ?? valueFor(file, 'permalink');
        if (url) {
            window.open(url, '_blank', 'noopener,noreferrer');
            return;
        }
        this.notifications.info(this.intl.t('cp.orders.d.file-not-ready'));
    }

    @task({ enqueue: true, maxConcurrency: 3 }) *queueFile(file) {
        if (!['queued', 'failed', 'timed_out', 'aborted'].includes(file.state)) return;

        if (file.type && !ACCEPTED_FILE_TYPES.includes(file.type)) {
            this.rejected = [...this.rejected, { name: file.name }];
            file.queue?.remove?.(file);
            return;
        }

        const done = () => {
            this.uploadQueue = this.uploadQueue.filter((queued) => queued !== file);
            file.queue?.remove?.(file);
        };

        try {
            this.uploadQueue = [...this.uploadQueue, file];
            const uploaded = yield this.fetch.uploadFile.perform(file, { path: 'uploads/customer-portal/order-files', type: 'order_file' }, null, done);
            const fileId = identifierFor(uploaded);
            if (!fileId) {
                done();
                this.notifications.warning(this.intl.t('cp.orders.d.file-not-added'));
                return;
            }
            const order = yield this.customerPortalOrderActions.attachOrderFiles.perform(this.args.order, [fileId]);
            this.syncOrder(order);
            done();
            this.notifications.success(this.intl.t('cp.orders.d.file-added'));
        } catch (error) {
            debug(`Customer portal order document upload failed: ${error.message}`);
            done();
            this.notifications.serverError(error);
        }
    }

    @task *deleteFile() {
        const file = this.deleting?.file;
        const fileId = identifierFor(file);
        if (!fileId) {
            this.deleting = null;
            this.notifications.warning(this.intl.t('cp.orders.d.file-not-found'));
            return;
        }
        try {
            const order = yield this.customerPortalOrderActions.deleteOrderFile.perform(this.args.order, fileId);
            this.syncOrder(order);
            this.deleting = null;
            this.notifications.success(this.intl.t('cp.orders.d.file-deleted'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}

function bytes(size) {
    if (size >= 1048576) return `${(size / 1048576).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(size / 1024))} KB`;
}

function kind(name, type) {
    const extension = String(name).split('.').pop();
    if (extension && extension !== name && extension.length <= 4) return extension.toUpperCase();
    return type.split('/').pop()?.toUpperCase() || null;
}
