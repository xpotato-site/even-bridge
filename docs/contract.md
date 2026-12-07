# even-bridge v0 表示ポート契約

この契約が定めるのはアプリと共通ライブラリの間、共通ライブラリとアダプターの間の入出力である。下記のポート名・型はこのPoCの仕様であり、公式SDKのシグネチャは互換表で別に扱う。[ADR-0001](adr/0001-display-transport.md)

## 消費側API

`createEvenBridge({ transport, clock, minIntervalMs, onEvent })` でアプリ内に一つの表示セッション管理器を作る。通常Webでは `transport` を省略できる。WebView専用の起動経路だけがアダプターを用意する。SDKがなくてもアプリ本来の操作面を利用できること。

| 操作 | 契約 |
|---|---|
| `connect(): Promise<boolean>` | 明示的に機能検出して接続する。新しい世代で表示セッションを利用できたら `true`、利用不可・失敗・無効化なら `false`。同じ世代への再呼出しはその接続結果を共有する。自動再接続しない。 |
| `publish({ text, expiresAt }): boolean` | 接続中または利用可能な世代で最新値一件を受け付ける。`true` は受理を表し、機器への配達確認は表さない。期限切れ、不正な入力、受付外の状態では `false`。 |
| `getStatus()` | `{ state, error }` を返す。状態は `idle / unavailable / connecting / ready / error / stopped`。エラーがなければ `null`。失敗コードは `probe-failed`、`open-failed`、`write-failed`、`close-failed`、`listener-failed`。SDKの応答本文や例外内の個人情報を公開しない。 |
| `disconnect()` / `stop()` | 前者は現在の世代を終え、改めて明示的に接続できる。後者は管理器を終了し、以降の接続・更新を受け付けない。ページからの離脱やアプリ終了は消費側が通知する。 |

フレームのキーは `text` と `expiresAt` のみ。前者は1〜80 Unicodeコードポイントで制御文字や空白だけの表示を受け付けない。後者は `clock.now()` と同じ時刻系の有限な絶対時刻（ミリ秒）。機器の表示文字数、フォントやグリフの保証値は別途実機で決める。星空アプリは計算済みの方角・高度、ランニングアプリは集計済みの距離・ペースなど、必要な表示だけを整形する。生GPS、軌跡、個人情報、カメラ、IMU、マイクのデータはこの契約に渡さない。自由文の機微情報の判定や匿名化をライブラリに委ねない。

## 更新と終了

1. 接続時に新しい世代を作る。準備中と書込み待ちの間は最新の有効なフレーム一件だけを保持する。切断・エラー・停止で保持値とタイマーを破棄する。次の接続に前回の値を持ち越さない。
2. 書込み開始から次の書込み開始までの最短更新間隔は既定250 ms。同じ管理器では再接続をまたいで適用する。試験で使う `clock` は `now()`、`setTimeout(fn, ms)`、`clearTimeout(id)` を備える。送信直前に時刻を再検査し、`expiresAt <= now()` の値を捨てる。期限は新規送信の限界で、すでに機器に出た表示の自動消去時刻ではない。
3. 物理書込みは世代をまたいで同時に一本まで。古い書込みが未完了なら、再接続後の新しいフレームも待つ。古い完了で解放できるのはその書込み枠だけ。新世代の状態を変更せず、送信時に新世代と期限を再確認する。
4. セッション終了後に届いた成立・失敗・入力イベントは破棄する。停止後は遅延処理から機器操作しない。異常終了は現在の世代を閉じて報告し、失敗フレームを自動で再試行しない。

## WebView専用アダプターの入出力

| ポート | アダプターが保証する動作 |
|---|---|
| `isAvailable(): boolean` | 専用エントリーポイントで利用条件を検出する。ユーザーエージェント文字列だけで可としない。通常WebからSDKを読み込んで探索しない。 |
| `createSession({ signal, onEvent })` | 同期的に、その接続が所有する独立したハンドルを返す。abort可能な `signal` と、その世代だけへのイベント通知を受け取る。 |
| `open(): Promise<void>` | WebViewブリッジ・表示領域と必要な購読を準備する。SDKの成功条件を照合してから解決し、準備できなければ失敗を返す。 |
| `write({ text, expiresAt }): Promise<void>` | 現在の領域にテキストを反映する。SDK呼出し前に非同期待機がある場合、待機後にも中止・世代・期限を確認する。遅延している機器書込みを残したまま完了扱いにしない。 |
| `close(): void` | 同期的にその世代への通知・新規操作を無効化し、購読と所有資源を解放する。abortと重複しても安全とし、他の世代の表示や購読は解放しない。 |

ポートの `open` と `write` は成功時に値を返さずPromiseを解決し、失敗時は拒否する。数値・真偽値・オブジェクトなどSDK由来の値をそのまま解決値として返した場合はポートの失敗として扱う。

イベントの形は `{ type }`。利用できる種類は `select`、`back`、`disconnected`。アダプターが検証済みのSDKイベントだけを写像し、共通ライブラリは未知の種類を無視する。消費側には種類だけを渡し、生のイベントや付加データを転送しない。操作イベントは `ready` でのみ通知する。切断は準備中でも現在の世代の終了に結び付ける。

## 互換表と検証ゲート

| 対象 | 今回確認できる範囲 | 次に合格すべき条件 |
|---|---|---|
| 通常Web相当／Node 22、テスト用transport | ローカルの共通API、テスト用の成功・失敗・遅延応答 | SDK未同梱で両消費例が動き、表示の有無が計算元に影響しない。 |
| `@evenrealities/even_hub_sdk` 0.0.16／Even App のWebView | 配布パッケージの型宣言を公式リファレンスとスターターに照合し、模擬ホストで起動、テキスト更新、購読解除と再接続を検証。 | 公式 Simulator 0.9.5 で両表示と論理再接続を確認済み。物理接続は実機ゲートへ。 |
| G2実機／ロック・切断・復帰 | 機器・Even App版・ファームウェア・公開は未検証 | 対応版を記録。短文表示と操作入力を確認し、ロック・解除、通信切断・明示的再接続、アプリ離脱・再起動時に古い表示要求や入力イベントが再生されないことを個別に検査する。 |

### Plugin の表示アダプター

専用エントリーポイントは `window.flutter_inappwebview.callHandler` が利用できるときだけ SDK を読み込む。`waitForEvenAppBridge()` の後にテキスト枠一つを `createStartUpPageContainer` で作る。成功値は数値の `0`。以降は同じ枠に `textContainerUpgrade` を使い、正確に `true` が返ったときだけ成功とする。ペイロードは公式スターターと同様に内容全体を渡す。ページ再構築と SDK のアプリ終了操作は呼ばない。[SDK リファレンス](https://github.com/even-realities/everything-evenhub/blob/main/plugins/everything-evenhub/skills/sdk-reference/SKILL.md) ・ [公式スターター](https://github.com/even-realities/evenhub-templates/blob/main/minimal/src/main.ts)

起動ページは Plugin の WebView ごとに一度だけ作る。論理切断はその世代の購読と更新要求を破棄する。再接続は起動ページを再利用し、作成中ならその決着を待つ。作成が拒否された場合は新しい WebView での起動が必要。送信を始めた SDK 操作は、その Promise が決着するまで後続の物理書込みを待たせる。期限切れや論理切断によるフレーム破棄は未送信の要求に適用する。表示済みの内容は、後続の更新やホスト自身の画面遷移まで残り得る。

| SDK の通知 | ポートへ渡す値 |
|---|---|
| `onEvenHubEvent` の `sysEvent` 内の `CLICK_EVENT`（ゼロ、またはイベント種別の省略） | `select` |
| 同じ `sysEvent` 内の `DOUBLE_CLICK_EVENT` | この Plugin の戻る操作として `back` |
| `onDeviceStatusChanged` の `DeviceConnectType.Disconnected` | `disconnected` |

購読はいずれも起動成功後に登録し、世代終了時に解除する。起動中の機器状態変化、ロック、バックグラウンド移行、機器の再接続後にホストが枠を保持するかは未確認。その他の入力やライフサイクル通知から切断を推測しない。イベントの付加データは消費側に渡さない。[公式入力ガイド](https://github.com/even-realities/everything-evenhub/blob/main/plugins/everything-evenhub/skills/handle-input/SKILL.md) ・ [SDK リファレンス](https://github.com/even-realities/everything-evenhub/blob/main/plugins/everything-evenhub/skills/sdk-reference/SKILL.md)

アダプターの契約試験では時刻と完了順を制御し、期限と頻度、古い応答、終了後のイベント、明示的な再接続を検査する。実機ではさらにSDKの返答と実際の表示を突き合わせる。同じライブラリを採用していても審査・公開は各アプリのidentityごとに行う。
