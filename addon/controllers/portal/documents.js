import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

const GROUP_ICON = { label: 'qrcode', proof: 'signature', photo: 'image', invoice: 'file-invoice-dollar', receipt: 'receipt', file: 'file-lines' };
const GROUPS = ['label', 'proof', 'photo', 'invoice', 'receipt', 'file'];

/** Every file on the customer's orders and account: labels, proof of delivery, photos and the rest. */
export default class PortalDocumentsController extends Controller {
    @service fetch;
    @service intl;
    @service notifications;
    @service customerPortalFormat;

    @tracked documents = [];
    @tracked loaded = false;
    @tracked failed = false;
    @tracked query = '';
    @tracked group = 'all';
    @tracked filterOpen = false;
    @tracked viewing = null;

    @task({ restartable: true }) *load() {
        this.failed = false;
        try {
            const response = yield this.fetch.get('documents', {}, { namespace: 'customer-portal/int/v1' });
            this.documents = response?.documents ?? [];
            this.loaded = true;
        } catch {
            this.failed = true;
        }
    }

    get isLoading() {
        return !this.loaded && !this.failed;
    }

    groupOf(document) {
        const type = String(document.type ?? '').toLowerCase();
        const mime = String(document.content_type ?? '').toLowerCase();
        if (/label/.test(type)) return 'label';
        if (/signature|proof|pod/.test(type)) return 'proof';
        if (/receipt/.test(type)) return 'receipt';
        if (/invoice/.test(type)) return 'invoice';
        if (mime.startsWith('image/') || /photo|image/.test(type)) return 'photo';
        return 'file';
    }

    get rows() {
        const format = this.customerPortalFormat;
        return this.documents.map((document) => {
            const group = this.groupOf(document);
            const mime = String(document.content_type ?? '').toLowerCase();
            const name = document.original_filename ?? document.name ?? document.public_id ?? this.intl.t('cp.documents.untitled');
            return {
                document,
                id: document.public_id ?? document.uuid ?? document.id,
                name,
                group,
                icon: GROUP_ICON[group],
                typeLabel: this.intl.t(`cp.documents.group.${group}`),
                orderId: document.order_public_id ?? document.order_uuid ?? null,
                orderLabel: document.order_tracking_number ?? document.order_public_id ?? null,
                created: format.day(document.created_at) ?? '-',
                url: document.url ?? null,
                isImage: mime.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(name),
                isPdf: mime === 'application/pdf' || /\.pdf$/i.test(name),
            };
        });
    }

    get groups() {
        const present = new Set(this.rows.map((row) => row.group));
        return [
            { value: 'all', label: this.intl.t('cp.documents.all-types') },
            ...GROUPS.filter((g) => present.has(g)).map((value) => ({ value, label: this.intl.t(`cp.documents.group.${value}`) })),
        ];
    }

    get groupLabel() {
        return this.groups.find((g) => g.value === this.group)?.label ?? this.intl.t('cp.documents.all-types');
    }

    get visibleRows() {
        const query = this.query.trim().toLowerCase();
        return this.rows.filter(
            (row) => (this.group === 'all' || row.group === this.group) && (!query || `${row.name} ${row.typeLabel} ${row.orderLabel ?? ''}`.toLowerCase().includes(query))
        );
    }

    @action search(event) {
        this.query = event.target.value;
    }

    @action clearSearch() {
        this.query = '';
        this.group = 'all';
    }

    @action openFilter() {
        this.filterOpen = true;
    }

    @action closeFilter() {
        this.filterOpen = false;
    }

    @action pickGroup(value) {
        this.group = value;
        this.filterOpen = false;
    }

    @action view(row) {
        if (!row.isImage && !row.isPdf) {
            window.open(row.url, '_blank', 'noopener,noreferrer');
            return;
        }
        this.viewing = row;
    }

    @action closeView() {
        this.viewing = null;
    }

    @action async download(row) {
        const record = this.fetch.normalizeModel ? this.fetch.normalizeModel(row.document, 'file') : null;
        if (typeof record?.download === 'function') {
            try {
                await record.download();
                return;
            } catch (error) {
                this.notifications.serverError(error);
                return;
            }
        }
        if (row.url) {
            window.open(row.url, '_blank', 'noopener,noreferrer');
            return;
        }
        this.notifications.info(this.intl.t('cp.documents.not-ready-text'));
    }
}
