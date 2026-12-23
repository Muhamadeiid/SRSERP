<?php

namespace App\Http\Middleware;

use Illuminate\Http\Middleware\TrustProxies as Middleware;
use Illuminate\Http\Request;

class TrustProxies extends Middleware
{
    public function handle(Request $request, \Closure $next)
    {
        // The production gateway (scripts/srs-gateway.js) runs on this machine
        // and passes the real client address, so loopback is always trusted.
        $this->proxies = array_values(array_unique(array_merge(config('srs.trusted_proxies', []), ['127.0.0.1', '::1'])));
        return parent::handle($request, $next);
    }
    /**
     * The trusted proxies for this application.
     *
     * @var array<int, string>|string|null
     */
    protected $proxies;

    /**
     * The headers that should be used to detect proxies.
     *
     * @var int
     */
    protected $headers =
        Request::HEADER_X_FORWARDED_FOR |
        Request::HEADER_X_FORWARDED_HOST |
        Request::HEADER_X_FORWARDED_PORT |
        Request::HEADER_X_FORWARDED_PROTO |
        Request::HEADER_X_FORWARDED_AWS_ELB;
}
