import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { ticketState, TICKET_TONE, ticketId, ticketNumber } from '../../../utils/ticket-view';
import { trackingNumber, orderIdentifier } from '../../../utils/order-view';

const NAMESPACE = 'customer-portal/int/v1';

export default class PortalSupportDetailsController extends Controller {
    @service fetch;
    @service intl;
    @service notifications;
    @service currentUser;
    @service customerPortalFormat;

    @tracked issue = null;
    @tracked comments = [];
    @tracked notFound = false;
    @tracked draft = '';
    @tracked editing = null;
    @tracked editDraft = '';
    @tracked deleting = null;
    @tracked replyFiles = [];

    reset() {
        this.issue = null;
        this.comments = [];
        this.notFound = false;
        this.draft = '';
        this.editing = null;
        this.deleting = null;
        this.replyFiles = [];
    }

    @task({ restartable: true }) *load(id) {
        try {
            const response = yield this.fetch.get(`issues/${id}`, {}, { namespace: NAMESPACE });
            if (!response?.issue) throw new Error('not found');
            this.issue = response.issue;
            this.comments = response.comments ?? [];
        } catch {
            this.notFound = true;
        }
    }

    get id() {
        return ticketId(this.issue);
    }

    get state() {
        return ticketState(this.issue);
    }

    get isClosed() {
        return this.state === 'closed';
    }

    get stateLabel() {
        return this.intl.t(`cp.support.state.${this.state}`);
    }

    get tone() {
        return TICKET_TONE[this.state];
    }

    get number() {
        return ticketNumber(this.issue);
    }

    label(kind, value) {
        if (!value) return null;
        const key = `cp.support.${kind}.${value}`;
        return this.intl.exists(key)
            ? this.intl.t(key)
            : String(value)
                  .replace(/[_-]+/g, ' ')
                  .replace(/^./, (c) => c.toUpperCase());
    }

    get priorityLabel() {
        return this.label('priority', this.issue?.priority);
    }

    get categoryLabel() {
        return this.label('category', this.issue?.category);
    }

    get tags() {
        return (Array.isArray(this.issue?.tags) ? this.issue.tags : []).filter(Boolean);
    }

    get order() {
        return this.issue?.order ?? null;
    }

    get orderId() {
        return this.order ? orderIdentifier(this.order) : (this.issue?.meta?.order_uuid ?? null);
    }

    get orderLabel() {
        return this.order ? trackingNumber(this.order) : null;
    }

    get attachments() {
        return this.filesOf(this.issue?.files ?? this.issue?.attachments ?? this.issue?.meta?.attachments);
    }

    filesOf(files) {
        return (Array.isArray(files) ? files : []).filter(Boolean).map((file) => ({
            file,
            name: file.original_filename ?? file.name ?? file.filename ?? this.intl.t('cp.support.attachment'),
            url: file.url ?? file.download_url ?? file.path,
            isImage: String(file.content_type ?? '').startsWith('image/'),
        }));
    }

    get created() {
        return this.customerPortalFormat.dayTime(this.issue?.created_at);
    }

    get updated() {
        return this.customerPortalFormat.dayTime(this.issue?.updated_at);
    }

    /** The report and every comment and reply, oldest first; the customer's own on the right. */
    get messages() {
        const flat = [];
        const walk = (list) =>
            (list ?? []).forEach((comment) => {
                flat.push(comment);
                walk(comment.replies);
            });
        walk(this.comments);
        flat.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
        return flat.map((comment) => {
            const mine = Boolean(comment.editable) || (comment.author_uuid && comment.author_uuid === this.currentUser.id);
            return {
                comment,
                id: comment.public_id ?? comment.uuid ?? comment.id,
                content: comment.content,
                files: this.filesOf(comment.files),
                mine,
                editable: Boolean(comment.editable) && !this.isClosed,
                author: mine ? null : comment.author?.name,
                time: mine ? this.intl.t('cp.support.you-at', { time: this.whenOf(comment.created_at) }) : this.whenOf(comment.created_at),
                isEditing: this.editing === comment,
            };
        });
    }

    whenOf(date) {
        const format = this.customerPortalFormat;
        const value = format.toDate(date);
        return value && format.isToday(value) ? format.time(value) : format.dayTime(value);
    }

    get reportTime() {
        return this.intl.t('cp.support.you-at', { time: this.whenOf(this.issue?.created_at) });
    }

    @action setDraft(event) {
        this.draft = event.target.value;
    }

    @action replyKey(event) {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            this.reply.perform();
        }
    }

    @action submitReply(event) {
        event.preventDefault();
        this.reply.perform();
    }

    @action setReplyFiles(files) {
        this.replyFiles = files;
    }

    /** A reply is words (two letters or more), files, or both. */
    @task({ drop: true }) *reply() {
        const content = this.draft.trim();
        const files = this.replyFiles.map((file) => file.id);
        if (content.length < 2 && !files.length) return;
        try {
            const body = files.length ? { files } : {};
            if (content.length >= 2) body.content = content;
            yield this.fetch.post(`issues/${this.id}/comments`, body, { namespace: NAMESPACE });
            this.draft = '';
            this.replyFiles = [];
            yield this.reloadComments.perform();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    /** Open a resolved or closed ticket again, to write on it. */
    @task({ drop: true }) *reopen() {
        try {
            const response = yield this.fetch.post(`issues/${this.id}/reopen`, {}, { namespace: NAMESPACE });
            if (response?.issue) this.issue = { ...this.issue, ...response.issue, files: this.issue.files, order: this.issue.order };
            this.notifications.success(this.intl.t('cp.support.reopened'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @task *reloadComments() {
        try {
            const response = yield this.fetch.get(`issues/${this.id}/comments`, {}, { namespace: NAMESPACE });
            this.comments = response?.comments ?? [];
        } catch {
            // The thread stays as it was.
        }
    }

    @action startEdit(message) {
        this.editing = message.comment;
        this.editDraft = message.content ?? '';
    }

    @action cancelEdit() {
        this.editing = null;
    }

    @action setEditDraft(event) {
        this.editDraft = event.target.value;
    }

    @action submitEdit(event) {
        event.preventDefault();
        this.saveEdit.perform();
    }

    @task({ drop: true }) *saveEdit() {
        const comment = this.editing;
        const content = this.editDraft.trim();
        if (!comment || content.length < 2) return;
        try {
            yield this.fetch.patch(`issues/${this.id}/comments/${comment.public_id ?? comment.uuid ?? comment.id}`, { content }, { namespace: NAMESPACE });
            this.editing = null;
            yield this.reloadComments.perform();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action askDelete(message) {
        this.deleting = message.comment;
    }

    @action cancelDelete() {
        this.deleting = null;
        this.replyFiles = [];
    }

    @task({ drop: true }) *confirmDelete() {
        const comment = this.deleting;
        if (!comment) return;
        try {
            yield this.fetch.delete(`issues/${this.id}/comments/${comment.public_id ?? comment.uuid ?? comment.id}`, {}, { namespace: NAMESPACE });
            this.deleting = null;
            this.notifications.success(this.intl.t('cp.support.reply-deleted'));
            yield this.reloadComments.perform();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action openFile(attachment) {
        if (attachment.url) window.open(attachment.url, '_blank', 'noopener,noreferrer');
    }
}
