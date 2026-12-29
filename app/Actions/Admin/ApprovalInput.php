<?php

namespace App\Actions\Admin;

use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class ApprovalInput
{
    /** @param array<string, mixed> $data
     * @return array<string, mixed>
     */
    public static function snapshot(Model $subject, array $data = []): array
    {
        return ['version' => self::version($subject), 'input' => $data];
    }

    private static function version(Model $subject): string
    {
        return hash('sha256', serialize($subject->getRawOriginal()));
    }

    /**
     * @template T of Model
     *
     * @param  class-string<T>  $class
     * @return T
     */
    public static function subject(ApiApprovalRequest $approval, string $class): Model
    {
        $model = $approval->subject;
        if (! $model instanceof $class || self::version($model) !== ($approval->payload['version'] ?? null)) {
            throw new ActionFailed(__('netkeep.api.precondition_failed'), 412, 'precondition_failed');
        }

        return $model;
    }

    public static function request(ApiApprovalRequest $approval, User $requester): Request
    {
        $request = Request::create('/', 'POST', $approval->payload['input'] ?? []);
        $request->setUserResolver(fn () => $requester);

        return $request;
    }

    public static function failure(HttpExceptionInterface $error): ActionFailed
    {
        return new ActionFailed($error->getMessage() ?: __('netkeep.api.precondition_failed'), $error->getStatusCode());
    }
}
