import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { debug } from '@ember/debug';
import { task } from 'ember-concurrency';
import { ACCEPTED_FILE_TYPES } from '../orders/documents';
import { identifierFor } from '../../../utils/model-access';

/**
 * Files to send with a ticket or a reply: a paperclip that uploads them to storage
 * at once, and a chip for each with a way to take it off. The parent keeps the list
 * (`@files`, each `{ id, name }`) and gets the new one with `@onChange`.
 */
export default class CpSupportAttachmentsComponent extends Component {
    @service fetch;
    @service intl;
    @service notifications;

    @tracked uploading = [];

    get files() {
        return this.args.files ?? [];
    }

    get accept() {
        return ACCEPTED_FILE_TYPES.join(',');
    }

    get queueName() {
        return `customer-portal-ticket-files-${this.args.name ?? 'reply'}`;
    }

    @action remove(entry) {
        this.args.onChange?.(this.files.filter((file) => file !== entry));
    }

    @task({ enqueue: true, maxConcurrency: 3 }) *upload(file) {
        if (!['queued', 'failed', 'timed_out', 'aborted'].includes(file.state)) return;
        const done = () => {
            this.uploading = this.uploading.filter((queued) => queued !== file);
            file.queue?.remove?.(file);
        };
        if (file.type && !ACCEPTED_FILE_TYPES.includes(file.type)) {
            done();
            this.notifications.warning(this.intl.t('cp.support.file-kind', { name: file.name }));
            return;
        }
        if (this.files.length >= 10) {
            done();
            this.notifications.warning(this.intl.t('cp.support.file-limit'));
            return;
        }
        try {
            this.uploading = [...this.uploading, file];
            const uploaded = yield this.fetch.uploadFile.perform(file, { path: 'uploads/customer-portal/ticket-files', type: 'ticket_file' }, null, done);
            const id = uploaded?.uuid ?? identifierFor(uploaded);
            done();
            if (!id) {
                this.notifications.warning(this.intl.t('cp.support.file-not-added', { name: file.name }));
                return;
            }
            this.args.onChange?.([...this.files, { id, name: file.name, isImage: String(file.type ?? '').startsWith('image/') }]);
        } catch (error) {
            debug(`Customer portal ticket upload failed: ${error.message}`);
            done();
            this.notifications.serverError(error);
        }
    }
}
