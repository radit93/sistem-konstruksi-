<?php

use App\Services\HseService;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

/*
 * Permit to Work yang lewat masa berlaku otomatis berstatus EXPIRED.
 * Layar dan ringkasan HSE juga memanggil aturan yang sama saat dibaca,
 * jadi status tetap benar walau scheduler belum dijalankan.
 */
Artisan::command('hse:expire-permits', function (HseService $service) {
    $count = $service->expirePermits();
    $this->info("{$count} permit ditandai kedaluwarsa.");
})->purpose('Tandai permit HSE yang lewat masa berlaku sebagai EXPIRED');

Schedule::command('hse:expire-permits')->everyFifteenMinutes();
