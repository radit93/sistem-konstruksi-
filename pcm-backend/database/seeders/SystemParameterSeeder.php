<?php

namespace Database\Seeders;

use App\Models\SystemParameter;
use Illuminate\Database\Seeder;

class SystemParameterSeeder extends Seeder
{
    public function run(): void
    {
        $parameters = [
            // Kategori Plant Area
            [
                'category' => 'plant_area',
                'code' => 'MPP',
                'name' => 'MPP Area',
                'description' => 'Main Process Plant Area',
                'sort_order' => 1,
            ],
            [
                'category' => 'plant_area',
                'code' => 'TANK_FARM',
                'name' => 'Tank Farm Area',
                'description' => 'Area Tangki Penyimpanan & Penampungan',
                'sort_order' => 2,
            ],
            [
                'category' => 'plant_area',
                'code' => 'FLARE',
                'name' => 'Flare & Vent Area',
                'description' => 'Area Pembakaran Gas Buang',
                'sort_order' => 3,
            ],
            [
                'category' => 'plant_area',
                'code' => 'UTILITY',
                'name' => 'Utility & Boiler Area',
                'description' => 'Area Utilitas, Air Pendingin & Uap',
                'sort_order' => 4,
            ],
            [
                'category' => 'plant_area',
                'code' => 'MANIFOLD',
                'name' => 'Metering & Manifold Station',
                'description' => 'Stasiun Pengukuran & Valve Manifold',
                'sort_order' => 5,
            ],
            [
                'category' => 'plant_area',
                'code' => 'PIPE_RACK',
                'name' => 'Offsite / Pipe Rack Header',
                'description' => 'Jalur Pipa Antar-Unit & Pipe Rack Utama',
                'sort_order' => 6,
            ],

            // Kategori Target Distribusi
            [
                'category' => 'distribution_target',
                'code' => 'WORKSHOP',
                'name' => 'Workshop Spool Fabrication',
                'description' => 'Bengkel Fabrikasi Spool Utama',
                'sort_order' => 1,
            ],
            [
                'category' => 'distribution_target',
                'code' => 'FIELD_ERECTION',
                'name' => 'Field Erection & Site Team',
                'description' => 'Tim Pemasangan Jalur Pipa Lapangan',
                'sort_order' => 2,
            ],
            [
                'category' => 'distribution_target',
                'code' => 'QAQC',
                'name' => 'QA/QC Department & Inspector',
                'description' => 'Tim Inspeksi Mutu & Pengujian NDT',
                'sort_order' => 3,
            ],
            [
                'category' => 'distribution_target',
                'code' => 'CLIENT_REP',
                'name' => 'Client / Owner Representative',
                'description' => 'Pihak Perwakilan Pemilik Proyek',
                'sort_order' => 4,
            ],
            [
                'category' => 'distribution_target',
                'code' => 'DOC_CONTROL',
                'name' => 'Document Control Archive',
                'description' => 'Arsip Resmi Master Transmittal',
                'sort_order' => 5,
            ],

            // Label atribut Material Standart per kategori.
            // Dipakai form Welding Map: judul kolom ke-4 menyesuaikan kategori
            // supaya nilai seperti "Heavy Hex" atau "RF Flanged" tidak salah
            // diberi label "Sch".
            [
                'category' => 'material_attribute',
                'code' => 'Pipe',
                'name' => 'Sch',
                'description' => 'Kolom schedule pipa',
                'sort_order' => 1,
            ],
            [
                'category' => 'material_attribute',
                'code' => 'Fitting',
                'name' => 'Sch',
                'description' => 'Kolom schedule fitting',
                'sort_order' => 2,
            ],
            [
                'category' => 'material_attribute',
                'code' => 'Flange',
                'name' => 'Sch & Facing',
                'description' => 'Kolom schedule sekaligus permukaan flange (RF/FF/RTJ)',
                'sort_order' => 3,
            ],
            [
                'category' => 'material_attribute',
                'code' => 'Valve',
                'name' => 'End Connection',
                'description' => 'Kolom tipe sambungan ujung valve',
                'sort_order' => 4,
            ],
            [
                'category' => 'material_attribute',
                'code' => 'Gasket',
                'name' => 'Gasket Type',
                'description' => 'Kolom tipe gasket',
                'sort_order' => 5,
            ],
            [
                'category' => 'material_attribute',
                'code' => 'Fastener',
                'name' => 'Thread & Head',
                'description' => 'Kolom tipe ulir dan kepala baut/mur',
                'sort_order' => 6,
            ],

            // Vendor / supplier contoh agar form penerimaan material langsung
            // bisa dipakai setelah instalasi (vendor wajib berasal dari master).
            [
                'category' => 'material_vendor',
                'code' => 'PT_BAJA_NUSANTARA',
                'name' => 'PT Baja Nusantara',
                'description' => 'Supplier pipa dan fitting carbon steel',
                'sort_order' => 1,
            ],
            [
                'category' => 'material_vendor',
                'code' => 'PT_PIPA_SEJAHTERA',
                'name' => 'PT Pipa Sejahtera',
                'description' => 'Supplier pipa seamless dan welded',
                'sort_order' => 2,
            ],
            [
                'category' => 'material_vendor',
                'code' => 'PT_TEKNIK_GLOBAL',
                'name' => 'PT Teknik Global',
                'description' => 'Supplier valve, flange, dan gasket',
                'sort_order' => 3,
            ],
            // Proses Las: istilah baku AWS/ASME, dipakai field welding_process
            // pada joint. Welder, WPS, dan Inspector QC adalah data proyek
            // nyata sehingga tidak diisi contoh di sini; superadmin menambahkannya
            // lewat Admin > Master Parameter.
            [
                'category' => 'welding_process',
                'code' => 'GTAW',
                'name' => 'GTAW',
                'description' => 'Gas Tungsten Arc Welding',
                'sort_order' => 1,
            ],
            [
                'category' => 'welding_process',
                'code' => 'SMAW',
                'name' => 'SMAW',
                'description' => 'Shielded Metal Arc Welding',
                'sort_order' => 2,
            ],
            [
                'category' => 'welding_process',
                'code' => 'GTAW_SMAW',
                'name' => 'GTAW + SMAW',
                'description' => 'Root GTAW, fill dan cap SMAW',
                'sort_order' => 3,
            ],
            [
                'category' => 'welding_process',
                'code' => 'FCAW',
                'name' => 'FCAW',
                'description' => 'Flux Cored Arc Welding',
                'sort_order' => 4,
            ],
            [
                'category' => 'welding_process',
                'code' => 'GMAW',
                'name' => 'GMAW',
                'description' => 'Gas Metal Arc Welding',
                'sort_order' => 5,
            ],
        ];

        foreach ($parameters as $param) {
            SystemParameter::firstOrCreate(
                ['category' => $param['category'], 'code' => $param['code'] ?? null],
                $param
            );
        }
    }
}
