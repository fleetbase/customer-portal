<?php

namespace Fleetbase\CustomerPortal\Services;

use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\FleetOps\Models\VendorPersonnel;
use Fleetbase\Models\Comment;
use Fleetbase\Models\Company;
use Fleetbase\Models\File;
use Fleetbase\Http\Resources\File as FileResource;
use Fleetbase\Models\User;
use Illuminate\Support\Collection;

class PortalSupportService
{
    public function queryForAccount(array $context)
    {
        return Issue::where('company_uuid', session('company'))
            ->where('meta->customer_portal->customer_uuid', $context['account']->uuid)
            ->where('meta->customer_portal->customer_type', $context['account_type']);
    }

    public function portalMeta(array $context, array $extra = []): array
    {
        return array_merge($extra, [
            'customer_portal' => [
                'customer_uuid' => $context['account']->uuid,
                'customer_type' => $context['account_type'],
                'contact_uuid'  => $context['contact']?->uuid,
            ],
        ]);
    }

    public function resolveIssue(string $id, array $context): Issue
    {
        return $this->queryForAccount($context)
            ->where(function ($query) use ($id) {
                $query->where('uuid', $id)
                    ->orWhere('public_id', $id)
                    ->orWhere('issue_id', $id);
            })
            ->firstOrFail();
    }

    public function commentsForIssue(Issue $issue)
    {
        return Comment::where('company_uuid', session('company'))
            ->where('subject_uuid', $issue->uuid)
            ->where('subject_type', Issue::class)
            ->whereNull('parent_comment_uuid')
            ->when(method_exists(Comment::class, 'scopeVisibleToCustomers'), fn ($query) => $query->visibleToCustomers())
            ->latest()
            ->get();
    }

    /**
     * Comments as the portal shows them: no `internal` comment or reply (the comment
     * resource keeps them on internal routes, which the portal's are), each with its files.
     */
    public function presentComments($comments): array
    {
        $rows  = \Fleetbase\Http\Resources\Comment::collection($comments)->resolve();
        $rows  = $this->withoutInternal($rows);
        $files = $this->filesFor($this->commentUuids($rows), Comment::class);

        return $this->attachFiles($rows, $files);
    }

    public function presentComment(Comment $comment): array
    {
        return $this->presentComments(collect([$comment]))[0] ?? [];
    }

    protected function withoutInternal(array $rows): array
    {
        return collect($rows)
            ->filter(fn ($row) => data_get($row, 'visibility') !== Comment::VISIBILITY_INTERNAL && data_get($row, 'meta.visibility') !== 'internal')
            ->map(function ($row) {
                $replies        = $this->toArrayDeep(data_get($row, 'replies', []));
                $row['replies'] = $this->withoutInternal(array_map(fn ($reply) => $this->toArrayDeep($reply), array_values($replies)));

                return $row;
            })
            ->values()
            ->all();
    }

    protected function toArrayDeep($value): array
    {
        if ($value === null) {
            return [];
        }

        if ($value instanceof \Illuminate\Http\Resources\Json\JsonResource) {
            return $value->resolve();
        }

        return $value instanceof \Illuminate\Contracts\Support\Arrayable ? $value->toArray() : (array) $value;
    }

    protected function commentUuids(array $rows): array
    {
        return collect($rows)
            ->flatMap(fn ($row) => array_merge([data_get($row, 'uuid')], $this->commentUuids((array) data_get($row, 'replies', []))))
            ->filter()
            ->values()
            ->all();
    }

    protected function attachFiles(array $rows, $files): array
    {
        return array_map(function ($row) use ($files) {
            $row['files']   = array_values($files->get(data_get($row, 'uuid'), []));
            $row['replies'] = $this->attachFiles((array) data_get($row, 'replies', []), $files);

            return $row;
        }, $rows);
    }

    /**
     * Files grouped by the record they belong to.
     */
    public function filesFor(array $subjectUuids, string $subjectType)
    {
        if (empty($subjectUuids)) {
            return collect();
        }

        return File::where('company_uuid', session('company'))
            ->whereIn('subject_uuid', $subjectUuids)
            ->latest()
            ->get()
            ->groupBy('subject_uuid')
            ->map(fn ($group) => FileResource::collection($group)->resolve());
    }

    public function issueFiles(Issue $issue): array
    {
        return array_values($this->filesFor([$issue->uuid], Issue::class)->get($issue->uuid, []));
    }

    /**
     * Give files the customer uploaded to a ticket or a reply. Only files of this
     * organization that this person uploaded and that belong to nothing yet are taken.
     */
    public function attachUploads($subject, array $files): int
    {
        $ids = collect($files)
            ->map(fn ($file) => is_string($file) ? $file : (data_get($file, 'uuid') ?? data_get($file, 'id')))
            ->filter()
            ->unique()
            ->values();

        if ($ids->isEmpty()) {
            return 0;
        }

        $uploads = File::where('company_uuid', session('company'))
            ->where('uploader_uuid', session('user'))
            ->whereNull('subject_uuid')
            ->where(fn ($query) => $query->whereIn('uuid', $ids)->orWhereIn('public_id', $ids))
            ->get();

        $uploads->each(fn (File $file) => $file->setKey($subject));

        return $uploads->count();
    }

    /**
     * Each issue's order as the portal links it: `order_id` (public id) and
     * `order_tracking_number`, for orders of this account only.
     */
    public function withOrderLinks(array $rows, array $context, PortalOrderService $orderService): array
    {
        $orderUuids = collect($rows)->map(fn ($row) => data_get($row, 'order_uuid') ?? data_get($row, 'meta.order_uuid'))->filter()->unique()->values();
        if ($orderUuids->isEmpty()) {
            return $rows;
        }

        $orders = $orderService->queryForAccount($context)
            ->whereIn('uuid', $orderUuids)
            ->with('trackingNumber')
            ->get(['uuid', 'public_id', 'tracking_number_uuid'])
            ->keyBy('uuid');

        return array_map(function ($row) use ($orders) {
            $order = $orders->get(data_get($row, 'order_uuid') ?? data_get($row, 'meta.order_uuid'));
            if ($order) {
                $row['order_id']              = $order->public_id;
                $row['order_tracking_number'] = data_get($order, 'trackingNumber.tracking_number') ?? data_get($row, 'order_tracking_number');
            }

            return $row;
        }, $rows);
    }

    public function resolveComment(Issue $issue, string $id): Comment
    {
        return Comment::where('company_uuid', session('company'))
            ->where('subject_uuid', $issue->uuid)
            ->where('subject_type', Issue::class)
            ->when(method_exists(Comment::class, 'scopeVisibleToCustomers'), fn ($query) => $query->visibleToCustomers())
            ->where(function ($query) use ($id) {
                $query->where('uuid', $id)
                    ->orWhere('public_id', $id)
                    ->orWhere('id', $id);
            })
            ->firstOrFail();
    }

    public function createComment(Issue $issue, string $content, ?Comment $parent = null): Comment
    {
        $attributes = [
            'company_uuid'  => session('company'),
            'author_uuid'   => session('user'),
            'content'       => $content,
            'subject_uuid'  => $issue->uuid,
            'subject_type'  => Issue::class,
        ];

        if ($parent) {
            $attributes['parent_comment_uuid'] = $parent->uuid;
        }

        return Comment::publish($attributes);
    }

    public function assertCommentAuthor(Comment $comment): void
    {
        abort_if($comment->author_uuid !== session('user'), 403, 'You can only manage your own comments.');
    }

    public function isCustomerPortalIssue(Issue $issue): bool
    {
        return filled(data_get($issue, 'meta.customer_portal.customer_uuid')) && filled(data_get($issue, 'meta.customer_portal.customer_type'));
    }

    public function customerUserUuidsForIssue(Issue $issue): array
    {
        $customerUuid = data_get($issue, 'meta.customer_portal.customer_uuid');
        $customerType = data_get($issue, 'meta.customer_portal.customer_type');

        if ($customerType === 'vendor') {
            return VendorPersonnel::where('vendor_uuid', $customerUuid)
                ->whereNotIn('status', ['inactive', 'disabled', 'suspended'])
                ->with('contact')
                ->get()
                ->pluck('contact.user_uuid')
                ->filter()
                ->unique()
                ->values()
                ->all();
        }

        $contact = Contact::where('uuid', $customerUuid)->first();

        return $contact?->user_uuid ? [$contact->user_uuid] : [];
    }

    public function operatorUserUuidsForIssue(Issue $issue): array
    {
        return $this->operatorRecipientUserUuidsForIssue($issue, includeReporter: true);
    }

    public function operatorRecipientUserUuidsForIssue(Issue $issue, bool $includeReporter = false): array
    {
        $userUuids = collect([$issue->assigned_to_uuid])->filter();

        if ($includeReporter) {
            $userUuids->push($issue->reported_by_uuid);
            $userUuids = $userUuids->filter();
        }

        if ($userUuids->isEmpty()) {
            $companyOwnerUuid = Company::where('uuid', $issue->company_uuid)->value('owner_uuid');
            $userUuids->push($companyOwnerUuid);
        }

        return $userUuids->filter()->unique()->values()->all();
    }

    public function operatorUsersForIssue(Issue $issue, ?string $excludeUserUuid = null, bool $includeReporter = false): Collection
    {
        $recipients = $this->usersForUuids($this->operatorRecipientUserUuidsForIssue($issue, $includeReporter), $excludeUserUuid);

        if ($recipients->isNotEmpty()) {
            return $recipients;
        }

        $companyOwnerUuid = Company::where('uuid', $issue->company_uuid)->value('owner_uuid');

        return $this->usersForUuids([$companyOwnerUuid], $excludeUserUuid);
    }

    public function customerUsersForIssue(Issue $issue, ?string $excludeUserUuid = null): Collection
    {
        return $this->usersForUuids($this->customerUserUuidsForIssue($issue), $excludeUserUuid);
    }

    public function usersForUuids(array $userUuids, ?string $excludeUserUuid = null): Collection
    {
        return User::whereIn('uuid', collect($userUuids)->filter()->unique()->values()->all())
            ->when($excludeUserUuid, fn ($query) => $query->where('uuid', '!=', $excludeUserUuid))
            ->whereNotNull('email')
            ->get()
            ->unique('email')
            ->values();
    }

    public function migrateCustomerOwnership($contact, $vendor): void
    {
        Issue::where('meta->customer_portal->customer_uuid', $contact->uuid)->get()->each(function (Issue $issue) use ($vendor) {
            $meta = (array) $issue->meta;
            data_set($meta, 'customer_portal.customer_uuid', $vendor->uuid);
            data_set($meta, 'customer_portal.customer_type', 'vendor');
            $issue->update(['meta' => $meta]);
        });
    }
}
