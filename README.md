# even-bridge

Xpotato アプリが計算済みの短い表示を Even G2 に渡すための、SDK 非依存の JavaScript ライブラリ。星空の方位・高度とランニングの距離・ペースを同じ `publish` で扱う。今回動かせる接続先は、応答順や切断を制御できるテスト用 transport。公式 SDK の型・動作、Even App の WebView、G2 実機、公開はいずれも未検証。

## 試す

このディレクトリで Node.js 22 を使う。インストール・ビルド・サーバーは不要。

```sh
node --test test/bridge.test.mjs
```

テストは両アプリの表示例を実行し、短時間に複数の値を受けた場合の書込み順、表示直前の期限、古い接続から届くイベントや応答を検査する。将来の SDK アダプターにも適用する契約試験は `test/port-contract.mjs` にある。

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

Even App では、アプリ固有の専用エントリーポイントから `createEvenBridge({ transport })` に対応を確認したアダプターを渡す。現在のリポジトリ内に公式 SDK の import はない。読み込む SDK と共有ライブラリの版は消費側で固定し、アプリ identity と審査も個別に扱う。今回の `src/bridge.mjs` の SHA-256 は `c5dcde4474ac5ce05fb13d8b3e856adfd0b70b5b2076b662f99dc3c91b921f5c`。

消費側は、表示を離れるときに `disconnect()`、管理器を使い終えたときに `stop()` を呼ぶ。例えば履歴キャッシュに入る `pagehide` では切断し、復帰後は明示的に接続して新しく計算した値を渡す。端末のロックをホストがどの通知で伝えるかは実機ゲートで確認する。

設計の選択理由は [ADR-0001](docs/adr/0001-display-transport.md)、状態遷移・アダプターの入出力・公式資料との対応・未検証の互換表は [表示ポート契約](docs/contract.md) に記載した。
