<?php

namespace App\Http\Controllers;

use App\Exceptions\ActionFailed;
use Illuminate\Http\RedirectResponse;

abstract class Controller
{
    protected function refuse(ActionFailed $failure): RedirectResponse
    {
        abort_unless($failure->recoverable, $failure->status, $failure->getMessage());

        return back()->with('error', $failure->getMessage());
    }
}
