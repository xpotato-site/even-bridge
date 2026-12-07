# even-bridge

Xpotato アプリが計算済みの短い表示を Even G2 に渡すための JavaScript ライブラリ。星空の方位・高度とランニングの距離・ペースを同じ `publish` で扱う。通常の Web 向けの共通 API と、Even App Plugin 専用の表示アダプターを用意している。

## 試す

このディレクトリで Node.js 22 を使う。インストール・ビルド・サーバーは不要。

```sh
node --test test/*.test.mjs
```

テストは両アプリの定型表示を使い、制御可能な transport と模擬 SDK ホストで書込み順、送信期限、切断後に届くイベントや応答を検査する。公式シミュレーターで試す手順は [ローカル表示フィクスチャ](docs/simulator.md) にある。

## アプリから使う

通常の Web では transport を指定しない。起動や本来の画面操作はそのまま続けられる。

```js
import { createEvenBridge } from "./src/bridge.mjs";
import { showRun, showSky } from "./examples/consumers.mjs";

const bridge = createEvenBridge();
const available = await bridge.connect(); // 通常の Web では false
const expiresAt = Date.now() + 2000;
showSky(bridge, { label: "土星", azimuthDeg: 156, altitudeDeg: 35, expiresAt });
showRun(bridge, { distanceKm: 2.4, paceSecondsPerKm: 315, expiresAt });
bridge.stop();
```

上の値は呼出例用の合成値である。各アプリは自身の管理器に、自身の表示例だけを渡す。期限はその値を計算した時刻から決める。待ち行列から取り出す時や再接続時に期限を付け直すと、古い計測値が新着として送られてしまう。

Even App では、アプリ固有の専用エントリーポイントから `createEvenBridge({ transport: createEvenAppTransport() })` を呼ぶ。`createEvenAppTransport` は `src/even-app-transport.mjs` が公開する。Plugin の WebView ごとに一つの transport と管理器を作る。試験で独自の時刻系を使う場合は、管理器に渡す `clock.now` と同じ関数をアダプターの `now` に渡す。読み込む SDK と共有ライブラリの版は消費側で固定し、アプリ identity と審査も個別に扱う。

消費側は、表示を離れるときに `disconnect()`、管理器を使い終えたときに `stop()` を呼ぶ。例えば履歴キャッシュに入る `pagehide` では切断し、復帰後は明示的に接続して新しく計算した値を渡す。端末のロックをホストがどの通知で伝えるかは実機ゲートで確認する。

設計の選択理由は [ADR-0001](docs/adr/0001-display-transport.md)、状態遷移・アダプターの入出力・公式資料との対応・未検証の互換表は [表示ポート契約](docs/contract.md) に記載した。
