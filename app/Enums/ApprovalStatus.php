<?php

namespace App\Enums;

enum ApprovalStatus: string
{
    case Pending = 'pending';
    case Rejected = 'rejected';
    case Expired = 'expired';
    case Executed = 'executed';
    case Failed = 'failed';
}
