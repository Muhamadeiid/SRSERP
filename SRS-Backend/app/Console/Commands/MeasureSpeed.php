<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Times the pages of the ERP on this machine: `php artisan srs:speed`.
 * Read-only (GET requests as an admin, inside this process). Prints times,
 * query counts and sizes, never any content.
 */
class MeasureSpeed extends Command
{
    protected $signature = 'srs:speed {--sql= : Show the slowest queries of the paths containing this text}';

    protected $description = 'Measure the speed of the main pages (read-only)';

    private const PATHS = [
        'Every page' => ['auth/me', 'notifications?tab=all&limit=50'],
        'Dashboard' => ['employees/stats', 'attendance?date={today}', 'attendance/dashboard-week?start_date={week}&end_date={today}', 'leave-requests?dashboard=overview',
            'procurement/prfs?summary=1', 'maintenance-tasks', 'withdrawals/stats', 'employees/upcoming-birthdays'],
        'Procurement' => ['procurement/prfs', 'procurement/pos?list=1', 'procurement/pos?summary=1', 'procurement/igis?list=1', 'procurement/suppliers', 'procurement/suppliers?summary=1', 'procurement/master-control', 'procurement/control-log'],
        'HR' => ['employees', 'employees/org-chart', 'leave-requests', 'leave-requests/calendar', 'assets', 'disciplinary-cases', 'resignation-requests', 'attendance?start_date={month}&end_date={today}'],
        'Other' => ['release-notes', 'inventory-items', 'incident-reports', 'it-assets', 'calendar/events?from={month}&to={today}', 'calendar/tasks', 'calendar/users', 'schedule?year={y}&month={m}', 'users', 'settings', 'projects', 'lookups'],
    ];

    public function handle(Kernel $kernel): int
    {
        $this->line(sprintf('PHP %s, database %s at %s, cache %s, log %s, config cached: %s, routes cached: %s',
            PHP_VERSION, DB::connection()->getDriverName(), config('database.connections.' . config('database.default') . '.host'),
            config('cache.default'), config('logging.channels.' . config('logging.default') . '.level', '?'),
            app()->configurationIsCached() ? 'yes' : 'NO', app()->routesAreCached() ? 'yes' : 'NO'));
        $this->database();
        $this->web();

        $user = User::where('role', 'admin')->where('is_active', true)->orderBy('id')->firstOrFail();
        $rows = [];
        $slow = [];
        foreach (self::PATHS as $group => $paths) {
            foreach ($paths as $path) {
                $path = strtr($path, ['{today}' => now()->toDateString(), '{week}' => now()->subDays(6)->toDateString(),
                    '{month}' => now()->startOfMonth()->toDateString(), '{y}' => now()->year, '{m}' => now()->month]);
                $queries = [];
                DB::flushQueryLog();
                DB::enableQueryLog();
                $request = Request::create("/api/{$path}", 'GET', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
                auth()->shouldUse('sanctum');
                auth('sanctum')->setUser($user);
                $start = microtime(true);
                $response = $kernel->handle($request);
                $body = (string) $response->getContent();
                $ms = (microtime(true) - $start) * 1000;
                $queries = DB::getQueryLog();
                DB::disableQueryLog();
                $rows[] = [$group, mb_strimwidth($path, 0, 44, '..'), $response->getStatusCode(), round($ms), count($queries), round(array_sum(array_column($queries, 'time'))), round(strlen($body) / 1024), round(strlen(gzencode($body, 5)) / 1024)];
                if ($this->option('sql') && str_contains($path, $this->option('sql'))) {
                    $slow = array_merge($slow, $queries);
                }
            }
        }
        $this->table(['Page', 'Request', 'HTTP', 'ms', 'Queries', 'SQL ms', 'KB', 'KB gzip'], $rows);

        usort($slow, fn ($a, $b) => $b['time'] <=> $a['time']);
        foreach (array_slice($slow, 0, 12) as $q) {
            $this->line(sprintf('%6.1f ms  %s', $q['time'], mb_strimwidth($q['query'], 0, 220, '..')));
        }

        return self::SUCCESS;
    }

    private function database(): void
    {
        $start = microtime(true);
        DB::purge();
        DB::select('select 1');
        $this->line(sprintf('Database connect: %.0f ms', (microtime(true) - $start) * 1000));
        if (DB::connection()->getDriverName() !== 'mysql') {
            return;
        }
        $vars = collect(DB::select("show variables where Variable_name in ('version','innodb_buffer_pool_size','innodb_flush_log_at_trx_commit','skip_name_resolve','max_connections')"))->pluck('Value', 'Variable_name');
        $this->line('Database settings: ' . $vars->map(fn ($v, $k) => "{$k}={$v}")->implode(', '));
        $tables = DB::select('select table_name as t, table_rows as r, round((data_length+index_length)/1048576,1) as mb from information_schema.tables where table_schema = database() order by data_length+index_length desc limit 10');
        $this->line('Largest tables: ' . collect($tables)->map(fn ($t) => "{$t->t} {$t->mb}MB/{$t->r}")->implode(', '));
    }

    /** What one small request costs from outside: worker directly, then through the gateway. */
    private function web(): void
    {
        foreach (['PHP worker' => 8101, 'Gateway' => 8000] as $name => $port) {
            $times = [];
            for ($i = 0; $i < 6; $i++) {
                $start = microtime(true);
                $ok = @file_get_contents("http://127.0.0.1:{$port}/api/health", false, stream_context_create(['http' => ['timeout' => 10, 'ignore_errors' => true]]));
                if ($ok === false) {
                    continue;
                }
                $times[] = (microtime(true) - $start) * 1000;
            }
            $this->line($name . " {$port} /api/health: " . ($times ? implode(', ', array_map(fn ($t) => round($t), $times)) . ' ms' : 'no answer'));
        }
    }
}
