<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Throwable;

class SystemHealthController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        abort_unless($request->user()?->isAdmin(), 403);

        $database = 'ok';
        $migrations = 'ok';
        try {
            DB::connection()->getPdo();
            if (!Schema::hasTable('migrations')) {
                $migrations = 'missing';
            }
        } catch (Throwable $e) {
            report($e);
            $database = 'unavailable';
            $migrations = 'unknown';
        }

        $status = $database === 'ok' && $migrations === 'ok' ? 'ok' : 'degraded';

        return response()->json([
            'status' => $status,
            'database' => $database,
            'migrations' => $migrations,
            'queue_connection' => config('queue.default'),
            'checked_at' => now()->toIso8601String(),
        ], $status === 'ok' ? 200 : 503);
    }
}
