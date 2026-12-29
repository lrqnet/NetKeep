<?php

namespace App\Actions\Admin;

use App\Models\BackupDestination;
use App\Services\AuditLogger;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class UpdateDestination
{
    public function __construct(private readonly AuditLogger $audit) {}

    public function handle(Request $request, BackupDestination $destination): void
    {
        $data = $this->validate($request, $destination);
        $destination->update($data);
        if (array_key_exists('enabled', $data)) {
            $this->audit->record('backup.destination_status_updated', $destination, ['active' => $destination->enabled]);
        }
        if (array_key_exists('minimum_copies', $data)) {
            $this->audit->record('backup.retention_updated', $destination, ['minimum_copies' => $destination->minimum_copies]);
        }
    }

    /** @return array<string, mixed> */
    public function validate(Request $request, BackupDestination $destination): array
    {
        abort_if($destination->is_system, 404);
        $data = $request->validate([
            'enabled' => ['required_without:minimum_copies', 'boolean'],
            'minimum_copies' => ['required_without:enabled', Rule::prohibitedIf($destination->type === 'git'), 'integer', 'between:0,100'],
        ]);

        return $data;
    }
}
