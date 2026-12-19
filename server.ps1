param(
    [int]$Port = 8765,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PublicDir = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir 'public'))
$DataDir = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir 'data'))
$StateFile = Join-Path $DataDir 'state.json'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

if (-not (Test-Path $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}

function Get-DefaultState {
    $todayPlus3 = (Get-Date).AddDays(3).ToString('yyyy-MM-dd')
    $todayPlus7 = (Get-Date).AddDays(7).ToString('yyyy-MM-dd')
    return [ordered]@{
        settings = [ordered]@{
            mode               = 'demo'
            autoCheckEnabled   = $true
            defaultIntervalSec = 60
            soundEnabled       = $true
            soundStyle         = 'chime'
            soundVolume        = 0.7
            browserNotify      = $true
            apiUrl             = ''
            apiMethod          = 'POST'
            apiAuthHeader      = 'Authorization'
            apiAuthValue       = ''
            apiExtraHeaders    = ''
            apiBodyTemplate    = '{"directions":{"forward":{"date":"{{date}}","depStationCode":"{{depCode}}","arvStationCode":"{{arvCode}}"}}}'
            apiTimeoutSec      = 15
        }
        watches  = @(
            [ordered]@{
                id             = 'watch-tash-sam'
                depCode        = '2900000'
                depName        = 'Ташкент (Центральный)'
                arvCode        = '2900700'
                arvName        = 'Самарканд'
                date           = $todayPlus3
                carType        = 'any'
                minSeats       = 1
                intervalSec    = 60
                enabled        = $true
                lastCheck      = $null
                lastStatus     = 'idle'
                lastMessage    = 'Ещё не проверялся'
                lastTrains     = @()
                totalFound     = 0
                demoForceSeats = $false
            },
            [ordered]@{
                id             = 'watch-tash-nav'
                depCode        = '2900000'
                depName        = 'Ташкент (Центральный)'
                arvCode        = '2900930'
                arvName        = 'Навои'
                date           = (Get-Date).AddDays(4).ToString('yyyy-MM-dd')
                carType        = 'any'
                minSeats       = 1
                intervalSec    = 60
                enabled        = $true
                lastCheck      = $null
                lastStatus     = 'idle'
                lastMessage    = 'Ещё не проверялся'
                lastTrains     = @()
                totalFound     = 0
                demoForceSeats = $false
            },
            [ordered]@{
                id             = 'watch-tash-buh'
                depCode        = '2900000'
                depName        = 'Ташкент (Центральный)'
                arvCode        = '2900800'
                arvName        = 'Бухара'
                date           = $todayPlus7
                carType        = 'Купе'
                minSeats       = 2
                intervalSec    = 120
                enabled        = $true
                lastCheck      = $null
                lastStatus     = 'idle'
                lastMessage    = 'Ещё не проверялся'
                lastTrains     = @()
                totalFound     = 0
                demoForceSeats = $false
            }
        )
        history  = @()
    }
}

function Load-State {
    if (-not (Test-Path $StateFile)) {
        $initial = Get-DefaultState
        Save-State $initial
        return $initial
    }
    try {
        $raw = [System.IO.File]::ReadAllText($StateFile, $Utf8NoBom)
        if ([string]::IsNullOrWhiteSpace($raw)) {
            $initial = Get-DefaultState
            Save-State $initial
            return $initial
        }
        $parsed = $raw | ConvertFrom-Json
        if (-not $parsed.watches) {
            $parsed | Add-Member -NotePropertyName watches -NotePropertyValue @() -Force
        }
        if (-not $parsed.history) {
            $parsed | Add-Member -NotePropertyName history -NotePropertyValue @() -Force
        }
        return $parsed
    } catch {
        Write-Warning "Не удалось прочитать state.json: $($_.Exception.Message). Создаю состояние по умолчанию."
        $fallback = Get-DefaultState
        Save-State $fallback
        return $fallback
    }
}

function Save-State($StateObj) {
    $json = $StateObj | ConvertTo-Json -Depth 15
    [System.IO.File]::WriteAllText($StateFile, $json, $Utf8NoBom)
}

function Send-Response {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [int]$StatusCode,
        [string]$ContentType,
        [byte[]]$Bytes
    )
    $Response.StatusCode = $StatusCode
    $Response.ContentType = $ContentType
    $Response.Headers['Cache-Control'] = 'no-store, no-cache, must-revalidate'
    $Response.Headers['X-Content-Type-Options'] = 'nosniff'
    $Response.ContentLength64 = $Bytes.Length
    $Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
    $Response.OutputStream.Close()
}

function Send-Json {
    param(
        [System.Net.HttpListenerResponse]$Response,
        [int]$StatusCode,
        $Payload
    )
    $json = $Payload | ConvertTo-Json -Depth 15 -Compress
    $bytes = $Utf8NoBom.GetBytes($json)
    Send-Response -Response $Response -StatusCode $StatusCode -ContentType 'application/json; charset=utf-8' -Bytes $bytes
}

function Read-RequestBody {
    param([System.Net.HttpListenerRequest]$Request)
    $reader = New-Object System.IO.StreamReader($Request.InputStream, $Utf8NoBom)
    try {
        return $reader.ReadToEnd()
    } finally {
        $reader.Dispose()
    }
}

function Get-MimeType {
    param([string]$Path)
    switch ([System.IO.Path]::GetExtension($Path).ToLowerInvariant()) {
        '.html' { return 'text/html; charset=utf-8' }
        '.css'  { return 'text/css; charset=utf-8' }
        '.js'   { return 'application/javascript; charset=utf-8' }
        '.json' { return 'application/json; charset=utf-8' }
        '.svg'  { return 'image/svg+xml' }
        '.png'  { return 'image/png' }
        '.ico'  { return 'image/x-icon' }
        default { return 'application/octet-stream' }
    }
}

function Normalize-ApiTrains {
    param($RawJson)

    $candidates = @()
    if ($null -eq $RawJson) { return @() }

    if ($RawJson -is [System.Array]) {
        $candidates = $RawJson
    } elseif ($RawJson.PSObject.Properties['trains']) {
        $candidates = @($RawJson.trains)
    } elseif ($RawJson.PSObject.Properties['data'] -and $RawJson.data) {
        $d = $RawJson.data
        if ($d -is [System.Array]) {
            $candidates = $d
        } elseif ($d.PSObject.Properties['directions'] -and $d.directions.PSObject.Properties['forward'] -and $d.directions.forward.PSObject.Properties['trains']) {
            $candidates = @($d.directions.forward.trains)
        } elseif ($d.PSObject.Properties['trains']) {
            $candidates = @($d.trains)
        }
    } elseif ($RawJson.PSObject.Properties['response'] -and $RawJson.response) {
        $r = $RawJson.response
        if ($r -is [System.Array]) {
            $candidates = $r
        } elseif ($r.PSObject.Properties['directions'] -and $r.directions.PSObject.Properties['forward'] -and $r.directions.forward.PSObject.Properties['trains']) {
            $candidates = @($r.directions.forward.trains)
        } elseif ($r.PSObject.Properties['trains']) {
            $candidates = @($r.trains)
        }
    } elseif ($RawJson.PSObject.Properties['directions'] -and $RawJson.directions.PSObject.Properties['forward'] -and $RawJson.directions.forward.PSObject.Properties['trains']) {
        $candidates = @($RawJson.directions.forward.trains)
    }

    $normalized = @()
    foreach ($t in $candidates) {
        if ($null -eq $t) { continue }
        $number = if ($t.PSObject.Properties['number']) { [string]$t.number } elseif ($t.PSObject.Properties['trainNumber']) { [string]$t.trainNumber } else { '—' }
        $brand = if ($t.PSObject.Properties['brand']) { [string]$t.brand } elseif ($t.PSObject.Properties['name']) { [string]$t.name } elseif ($t.PSObject.Properties['type']) { [string]$t.type } else { 'Поезд' }
        $depTime = if ($t.PSObject.Properties['departureDate']) { [string]$t.departureDate } elseif ($t.PSObject.Properties['depTime']) { [string]$t.depTime } elseif ($t.PSObject.Properties['departureTime']) { [string]$t.departureTime } else { '—' }
        $arvTime = if ($t.PSObject.Properties['arrivalDate']) { [string]$t.arrivalDate } elseif ($t.PSObject.Properties['arvTime']) { [string]$t.arvTime } elseif ($t.PSObject.Properties['arrivalTime']) { [string]$t.arrivalTime } else { '—' }
        $duration = if ($t.PSObject.Properties['timeOnWay']) { [string]$t.timeOnWay } elseif ($t.PSObject.Properties['duration']) { [string]$t.duration } else { '' }

        $carsOut = @()
        $carsRaw = $null
        if ($t.PSObject.Properties['cars']) { $carsRaw = @($t.cars) }
        elseif ($t.PSObject.Properties['carriages']) { $carsRaw = @($t.carriages) }
        elseif ($t.PSObject.Properties['tariffs']) { $carsRaw = @($t.tariffs) }

        if ($carsRaw) {
            foreach ($c in $carsRaw) {
                if ($null -eq $c) { continue }
                $cType = if ($c.PSObject.Properties['type']) { [string]$c.type } elseif ($c.PSObject.Properties['className']) { [string]$c.className } elseif ($c.PSObject.Properties['name']) { [string]$c.name } else { 'Вагон' }
                $free = 0
                if ($c.PSObject.Properties['freeSeats']) { $free = [int]$c.freeSeats }
                elseif ($c.PSObject.Properties['seats']) { $free = [int]$c.seats }
                elseif ($c.PSObject.Properties['availableSeats']) { $free = [int]$c.availableSeats }
                elseif ($c.PSObject.Properties['count']) { $free = [int]$c.count }

                $price = 0
                if ($c.PSObject.Properties['tariffs'] -and $c.tariffs -and $c.tariffs.Count -gt 0 -and $c.tariffs[0].PSObject.Properties['tariff']) {
                    $price = [double]$c.tariffs[0].tariff
                } elseif ($c.PSObject.Properties['price']) {
                    $price = [double]$c.price
                } elseif ($c.PSObject.Properties['tariff']) {
                    $price = [double]$c.tariff
                }

                $carsOut += [ordered]@{
                    type      = $cType
                    freeSeats = $free
                    price     = [int][Math]::Round($price)
                }
            }
        }

        $normalized += [ordered]@{
            number   = $number
            brand    = $brand
            depTime  = $depTime
            arvTime  = $arvTime
            duration = $duration
            cars     = $carsOut
        }
    }
    return $normalized
}

function Invoke-CustomApiCheck {
    param(
        $Watch,
        $Settings
    )
    $url = [string]$Settings.apiUrl
    if ([string]::IsNullOrWhiteSpace($url)) {
        return [ordered]@{
            status  = 'error'
            message = 'Не указан URL партнёрского/официального API в настройках источника данных.'
            trains  = @()
            source  = 'custom_api'
            httpCode = 0
        }
    }

    if (-not ($url -match '^https?://')) {
        return [ordered]@{
            status  = 'error'
            message = 'URL API должен начинаться с http:// или https://'
            trains  = @()
            source  = 'custom_api'
            httpCode = 0
        }
    }

    $method = ([string]$Settings.apiMethod).ToUpperInvariant()
    if ($method -ne 'GET' -and $method -ne 'POST') { $method = 'POST' }

    $timeoutSec = [int]$Settings.apiTimeoutSec
    if ($timeoutSec -lt 3 -or $timeoutSec -gt 60) { $timeoutSec = 15 }

    $encodedDep = [System.Uri]::EscapeDataString([string]$Watch.depCode)
    $encodedArv = [System.Uri]::EscapeDataString([string]$Watch.arvCode)
    $encodedDate = [System.Uri]::EscapeDataString([string]$Watch.date)

    $finalUrl = $url.Replace('{{depCode}}', $encodedDep).Replace('{{arvCode}}', $encodedArv).Replace('{{date}}', $encodedDate)

    $req = [System.Net.HttpWebRequest]::Create($finalUrl)
    $req.Method = $method
    $req.Timeout = $timeoutSec * 1000
    $req.ReadWriteTimeout = $timeoutSec * 1000
    $req.Accept = 'application/json'
    $req.UserAgent = 'UzRailwayMonitor/1.0'

    $authHeader = [string]$Settings.apiAuthHeader
    $authValue = [string]$Settings.apiAuthValue
    if (-not [string]::IsNullOrWhiteSpace($authHeader) -and -not [string]::IsNullOrWhiteSpace($authValue)) {
        $req.Headers[$authHeader.Trim()] = $authValue.Trim()
    }

    if (-not [string]::IsNullOrWhiteSpace([string]$Settings.apiExtraHeaders)) {
        $lines = ([string]$Settings.apiExtraHeaders) -split "`r?`n"
        foreach ($line in $lines) {
            $idx = $line.IndexOf(':')
            if ($idx -gt 0) {
                $hName = $line.Substring(0, $idx).Trim()
                $hVal = $line.Substring($idx + 1).Trim()
                if ($hName -and $hVal) {
                    if ($hName -ieq 'Content-Type') { $req.ContentType = $hVal }
                    elseif ($hName -ieq 'Accept') { $req.Accept = $hVal }
                    elseif ($hName -ieq 'User-Agent') { $req.UserAgent = $hVal }
                    else { $req.Headers[$hName] = $hVal }
                }
            }
        }
    }

    if ($method -eq 'POST') {
        $tpl = [string]$Settings.apiBodyTemplate
        if ([string]::IsNullOrWhiteSpace($tpl)) { $tpl = '{}' }
        $bodyStr = $tpl.
            Replace('{{depCode}}', [string]$Watch.depCode).
            Replace('{{arvCode}}', [string]$Watch.arvCode).
            Replace('{{date}}', [string]$Watch.date).
            Replace('{{depName}}', [string]$Watch.depName).
            Replace('{{arvName}}', [string]$Watch.arvName)
        $bodyBytes = $Utf8NoBom.GetBytes($bodyStr)
        $req.ContentType = 'application/json; charset=utf-8'
        $req.ContentLength = $bodyBytes.Length
        $reqStream = $req.GetRequestStream()
        $reqStream.Write($bodyBytes, 0, $bodyBytes.Length)
        $reqStream.Close()
    }

    $respText = ''
    $httpCode = 0
    try {
        $resp = [System.Net.HttpWebResponse]$req.GetResponse()
        $httpCode = [int]$resp.StatusCode
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), $Utf8NoBom)
        $respText = $sr.ReadToEnd()
        $sr.Close()
        $resp.Close()
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) {
            $errResp = [System.Net.HttpWebResponse]$_.Exception.Response
            $httpCode = [int]$errResp.StatusCode
            $sr = New-Object System.IO.StreamReader($errResp.GetResponseStream(), $Utf8NoBom)
            $respText = $sr.ReadToEnd()
            $sr.Close()
            $errResp.Close()

            if ($respText -match 'RISK_FLOW_REQUIRED' -or $httpCode -eq 403) {
                return [ordered]@{
                    status   = 'blocked'
                    httpCode = $httpCode
                    source   = 'custom_api'
                    message  = "API вернул HTTP $httpCode (антибот/ограничение доступа). Обход защиты отключён — используйте официальный B2B-ключ или откройте сайт вручную."
                    trains   = @()
                }
            }
            return [ordered]@{
                status   = 'error'
                httpCode = $httpCode
                source   = 'custom_api'
                message  = "API вернул ошибку HTTP $httpCode."
                trains   = @()
            }
        }
        return [ordered]@{
            status   = 'error'
            httpCode = 0
            source   = 'custom_api'
            message  = "Ошибка соединения с API: $($_.Exception.Message)"
            trains   = @()
        }
    }

    try {
        $jsonObj = $respText | ConvertFrom-Json
    } catch {
        return [ordered]@{
            status   = 'error'
            httpCode = $httpCode
            source   = 'custom_api'
            message  = "Ответ API не является корректным JSON (HTTP $httpCode)."
            trains   = @()
        }
    }

    if ($jsonObj.PSObject.Properties['parameters'] -and $jsonObj.parameters -and $jsonObj.parameters.PSObject.Properties['riskCode']) {
        return [ordered]@{
            status   = 'blocked'
            httpCode = $httpCode
            source   = 'custom_api'
            message  = "Сервер потребовал проверку доступа ($($jsonObj.parameters.riskCode)). Обход защиты отключён."
            trains   = @()
        }
    }

    $trains = @(Normalize-ApiTrains -RawJson $jsonObj)
    return [ordered]@{
        status   = 'ok'
        httpCode = $httpCode
        source   = 'custom_api'
        message  = "Получено поездов от API: $($trains.Count)"
        trains   = $trains
    }
}

function Invoke-DemoCheck {
    param(
        $Watch,
        [bool]$ForceSeats = $false
    )
    $rng = New-Object System.Random
    $roll = if ($ForceSeats) { 100 } else { $rng.Next(0, 100) }
    $hasAfro = $ForceSeats -or ($roll -ge 62)
    $hasSharq = $ForceSeats -or ($roll -ge 48)
    $hasNight = $ForceSeats -or ($roll -ge 55)

    $trains = @(
        [ordered]@{
            number   = '760Ф'
            brand    = 'Afrosiyob'
            depTime  = '07:28'
            arvTime  = '09:41'
            duration = '2 ч 13 мин'
            cars     = @(
                [ordered]@{ type = 'Эконом'; freeSeats = $(if ($hasAfro) { $rng.Next(1, 9) } else { 0 }); price = 250000 },
                [ordered]@{ type = 'Бизнес'; freeSeats = $(if ($hasAfro -and $rng.Next(0, 2) -eq 1) { $rng.Next(1, 4) } else { 0 }); price = 390000 },
                [ordered]@{ type = 'VIP'; freeSeats = $(if ($ForceSeats) { 2 } else { 0 }); price = 560000 }
            )
        },
        [ordered]@{
            number   = '012Ф'
            brand    = 'Sharq'
            depTime  = '09:00'
            arvTime  = '12:20'
            duration = '3 ч 20 мин'
            cars     = @(
                [ordered]@{ type = 'Сидячий'; freeSeats = $(if ($hasSharq) { $rng.Next(1, 14) } else { 0 }); price = 145000 },
                [ordered]@{ type = 'Купе'; freeSeats = $(if ($hasSharq -and ($ForceSeats -or $rng.Next(0, 3) -eq 1)) { $rng.Next(1, 5) } else { 0 }); price = 210000 }
            )
        },
        [ordered]@{
            number   = '058Ф'
            brand    = 'Скорый'
            depTime  = '21:10'
            arvTime  = '01:05'
            duration = '3 ч 55 мин'
            cars     = @(
                [ordered]@{ type = 'Плацкарт'; freeSeats = $(if ($hasNight) { $rng.Next(1, 12) } else { 0 }); price = 128000 },
                [ordered]@{ type = 'Купе'; freeSeats = $(if ($hasNight -and ($ForceSeats -or $rng.Next(0, 2) -eq 1)) { $rng.Next(1, 6) } else { 0 }); price = 195000 },
                [ordered]@{ type = 'СВ'; freeSeats = $(if ($ForceSeats) { 2 } else { 0 }); price = 365000 }
            )
        }
    )

    return [ordered]@{
        status   = 'ok'
        httpCode = 200
        source   = 'demo'
        message  = 'Демо-проверка выполнена (симуляция расписания UzRailway).'
        trains   = $trains
    }
}

$Prefix = "http://127.0.0.1:$Port/"
$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Prefix)

try {
    $Listener.Start()
} catch {
    Write-Error "Не удалось запустить сервер на $Prefix. Возможно, порт занят. Подробности: $($_.Exception.Message)"
    exit 1
}

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host " UzRailway Monitor запущен!" -ForegroundColor Green
Write-Host " Откройте в браузере: $Prefix" -ForegroundColor Yellow
Write-Host " Для остановки нажмите Ctrl+C" -ForegroundColor DarkGray
Write-Host "==============================================" -ForegroundColor Cyan

if (-not $NoBrowser) {
    Start-Process $Prefix | Out-Null
}

try {
    while ($Listener.IsListening) {
        $context = $Listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = $req.Url.AbsolutePath
        $method = $req.HttpMethod.ToUpperInvariant()

        try {
            if ($path -eq '/api/health' -and $method -eq 'GET') {
                Send-Json -Response $res -StatusCode 200 -Payload ([ordered]@{
                    ok        = $true
                    service   = 'uzrailway-monitor'
                    timestamp = (Get-Date).ToString('o')
                })
                continue
            }

            if ($path -eq '/api/state' -and $method -eq 'GET') {
                $state = Load-State
                Send-Json -Response $res -StatusCode 200 -Payload $state
                continue
            }

            if ($path -eq '/api/state' -and $method -eq 'PUT') {
                $body = Read-RequestBody -Request $req
                $incoming = $body | ConvertFrom-Json
                Save-State $incoming
                Send-Json -Response $res -StatusCode 200 -Payload ([ordered]@{ ok = $true })
                continue
            }

            if ($path -eq '/api/check' -and $method -eq 'POST') {
                $body = Read-RequestBody -Request $req
                $payload = $body | ConvertFrom-Json
                $state = Load-State
                $mode = if ($payload.PSObject.Properties['mode'] -and $payload.mode) { [string]$payload.mode } else { [string]$state.settings.mode }
                $forceSeats = $false
                if ($payload.PSObject.Properties['forceSeats']) { $forceSeats = [bool]$payload.forceSeats }

                $settings = if ($payload.PSObject.Properties['settings'] -and $payload.settings) { $payload.settings } else { $state.settings }
                $watch = $payload.watch

                if ($mode -eq 'custom_api') {
                    $result = Invoke-CustomApiCheck -Watch $watch -Settings $settings
                } else {
                    $result = Invoke-DemoCheck -Watch $watch -ForceSeats $forceSeats
                }

                $result['checkedAt'] = (Get-Date).ToString('o')
                Send-Json -Response $res -StatusCode 200 -Payload $result
                continue
            }

            if ($path -eq '/api/reset' -and $method -eq 'POST') {
                $fresh = Get-DefaultState
                Save-State $fresh
                Send-Json -Response $res -StatusCode 200 -Payload $fresh
                continue
            }

            if ($path.StartsWith('/api/')) {
                Send-Json -Response $res -StatusCode 404 -Payload ([ordered]@{ error = 'API endpoint not found' })
                continue
            }

            $rel = if ($path -eq '/' -or [string]::IsNullOrEmpty($path)) { 'index.html' } else { $path.TrimStart('/') }
            $rel = $rel.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $PublicDir $rel))

            if (-not $fullPath.StartsWith($PublicDir, [System.StringComparison]::OrdinalIgnoreCase)) {
                Send-Json -Response $res -StatusCode 403 -Payload ([ordered]@{ error = 'Forbidden' })
                continue
            }

            if (-not (Test-Path $fullPath -PathType Leaf)) {
                $fullPath = Join-Path $PublicDir 'index.html'
            }

            if (-not (Test-Path $fullPath -PathType Leaf)) {
                Send-Json -Response $res -StatusCode 404 -Payload ([ordered]@{ error = 'File not found' })
                continue
            }

            $bytes = [System.IO.File]::ReadAllBytes($fullPath)
            $mime = Get-MimeType -Path $fullPath
            Send-Response -Response $res -StatusCode 200 -ContentType $mime -Bytes $bytes
        } catch {
            try {
                Send-Json -Response $res -StatusCode 500 -Payload ([ordered]@{
                    error = $_.Exception.Message
                })
            } catch {
                # Клиент мог закрыть соединение
            }
        }
    }
} finally {
    $Listener.Stop()
    $Listener.Close()
}
