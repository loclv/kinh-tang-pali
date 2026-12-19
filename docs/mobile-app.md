# Ứng dụng iOS / Android

Ứng dụng Expo nằm ở [`apps/mobile/`](../apps/mobile/). Reader native dùng JSON được
sinh từ cùng `composeDocument()` và `playlistTracks()` mà website dùng. Website
Astro vẫn là nguồn nội dung và thứ tự; app không có bản dịch hay quy trình biên tập
riêng. Gói JSON được sinh tại build, gồm segment ID, attribution, layer, trạng thái
và gap.

## Phần được dùng chung

| Thành phần | Nguồn và trách nhiệm |
| --- | --- |
| Pāli, English được cấp phép, Việt 2026, UID và trạng thái | `composeDocument()` từ store JSON đã ghim |
| Mục lục và tìm kiếm | JSON catalog và chỉ mục từ khóa, sinh từ cùng store |
| Audio và các bản diễn giải | `playlistTracks()`; URL MP3, phần audio và nhãn nghe duyệt, không có tệp MP3 trong gói |
| Nghe tiếp từ lịch sử | Đọc metadata hiện hành từ `/app/audio/<collection>/<uid>.json`, sinh bằng cùng `loadAudio` của website |
| Màu và dấu silhouette Buddha | Registry `source/design-tokens.json` và `source/brand-mark.json` |
| Mô hình văn bản web / app | `src/lib/canon/`; cùng UID, segment ID, layer, provenance và trạng thái biên tập |
| Vị trí đọc, dấu trang, lịch sử nghe và ghi chú riêng | SQLite trong ứng dụng trên thiết bị |
| Phát khi khóa màn hình | `expo-audio`, độc lập với vòng đời reader native |

Giao diện hỗ trợ tiếng Anh và tiếng Việt. Lần mở đầu, app chọn ngôn ngữ đầu tiên
được hệ điều hành ưu tiên mà app hỗ trợ; nếu không có, dùng tiếng Anh. Lựa chọn
được lưu riêng trên thiết bị và có thể đổi trong Cài đặt. Giao diện tiếng Anh mở
lớp English làm mặc định; giao diện tiếng Việt mở Việt 2026. Tên bài lấy từ bản
đang chọn, dùng Pāli khi edition English không có tên Anh. Đoạn English thiếu vẫn
hiện rõ là thiếu; không tự thay bằng tiếng Việt. Người đọc vẫn có thể chọn Pāli
hoặc lớp khác trong bài. Tùy chọn giao diện không nằm trong tệp sao lưu tiến độ.

Home chọn một gợi ý đọc mỗi ngày từ các bài ngắn đã xuất bản có bản dịch dự án
ngoại tuyến. Với giao diện English, gợi ý chỉ chọn bài có đoạn English trong gói.
Việc chọn dựa trên ngày địa phương, không gọi mạng, không ghi lịch sử hay chuỗi
ngày. Đây là lời gợi ý để khám phá thư viện, không phải lộ trình thực hành do
hội đồng biên tập xác nhận.

Ứng dụng hiện dùng Expo SDK 58, React 19.3 và React Native 0.88. Các dependency của
app có lockfile riêng; cài trong `apps/mobile`, không nâng dependency của Astro để
phục vụ app.

## Chạy lần đầu

Dùng Node 24.3 trở lên, theo `engines` của app. Từ gốc repository:

```bash
cd apps/mobile
npm ci
npm --prefix ../.. run source:sync:manifest
npm --prefix ../.. run mobile:database
npx expo start --dev-client
```

Reader mở JSON được biên dịch cùng ứng dụng; cài mới không tải, chép hay giải nén
database. Mục lục mở ngay cả khi bật chế độ máy bay. Audio và các liên kết nguồn mở
trên website vẫn cần Internet. Chạy `mobile:database` trước khi export/build để tạo
các module JSON tĩnh mà Metro đưa vào binary.

App nhận link nội bộ `kinhtangpali://sutta/<bộ>/<uid>` (preview dùng
`kinhtangpali-preview://…`) và mở đúng UID trong thư viện JSON trên máy. Link ngoài
hoặc route không thuộc năm bộ được bỏ qua.

Với Xcode trên macOS hoặc Android Studio / Android SDK đã cài:

```bash
# Chạy tại apps/mobile; chọn một nền tảng.
npx expo run:ios --device
npx expo run:android --device
```

Sau khi cài development build, dùng `npm start` để mở Metro ở chế độ dev client.
Lệnh `run` tạo native project từ app config khi cần. Sau khi thay native dependency
hoặc config plugin, dựng lại binary. `npm start` chỉ khởi động Metro, không thay
native capabilities của binary đã cài.

### Sinh JSON chung cho web và mobile

`npm run mobile:database` gọi `composeDocument()` cho mọi UID trong năm catalog,
sinh mục lục, chỉ mục tìm kiếm toàn văn và playlist metadata. Nó lấy đúng segment
ID, text, gap, credit, license và editorial status của web reader. Script tạo các
tệp JSON trong `apps/mobile/src/offline-data/` cùng registry `require()` tĩnh; Metro
đóng gói từng bài theo kiểu lazy load. ZIP chỉ giúp chuyển dữ liệu lên EAS; hook
`eas-build-post-install` bung JSON trước khi Metro bundle, nên ZIP không vào binary
và app không giải nén khi mở lần đầu. Tệp sinh được bỏ qua trong git.

English Sujato được đóng gói theo Bilara `LICENSE.md` ở commit đã pin, được ghi blob
vào `source/suttacentral.lock.json`. `vietnamese-current` không được đóng gói khi
license là `NOASSERTION`; trang app nói rõ lớp đó cần đọc trên website. Legacy HTML
không phải một store layer và cũng không nằm trong mobile database.

## Tiến độ được giữ như thế nào

Tiến độ đọc lưu ID segment hiện có, độ lệch trong segment, tỷ lệ trang dự phòng
và chế độ đọc. ID ổn định giúp tiếp tục đúng chỗ khi đổi cỡ chữ hoặc chiều rộng
màn hình; tỷ lệ trang chỉ dùng khi không còn tìm được segment. Đây là vị trí
tiếp tục đọc, không phải phép đo người dùng đã hiểu hay hoàn tất bài kinh.

FlatList cuộn theo segment và chỉ dựng các hàng đang nhìn thấy. Reader lưu segment
hiện tại, lớp văn bản, cỡ chữ và tỷ lệ cuộn. Nút quay lại chụp vị trí trước khi
rời bài; yêu cầu điều hướng mới hơn vô hiệu hóa yêu cầu cũ.

Tiến độ nghe tách theo bài, bản nghe và nguồn media. Bản kinh văn và bản diễn giải
không dùng chung mốc nghe. Audio nhiều phần dùng thời gian cộng dồn của cả bài;
khi thay nguồn hoặc danh sách phần, không áp dụng mốc cũ vào một bản thu khác.
Mỗi lần đổi bài, app lưu mốc của bài hiện tại trước khi chuyển. Lịch sử nghe và vị trí
được giữ riêng theo từng bản thu; màn hình `Đang nghe` / `Audio gần đây` cho phép
tiếp tục lại từ mốc đã lưu.
Nghe tiếp từ lịch sử lấy lại metadata của website; một URL đã lưu không tự trở
thành bản thu hiện hành. Nếu bản nghe được chọn đã bị gỡ, không âm thầm đổi sang
bản khác. Lần mở lại không tự phát âm thanh: người dùng chọn nghe tiếp.

App ghi tiến độ định kỳ và tại các mốc như tạm dừng, tua, đổi bài hoặc vào nền.
Hệ điều hành có thể dừng tiến trình ngay lập tức; không hứa giữ chính xác giây
cuối cùng sau mọi kiểu force quit.

Nếu SQLite chưa ghi được, app giữ các snapshot chưa lưu trong bộ nhớ qua cả
đổi bài, tự sang bài và dừng nghe. Thông báo còn hiện khi đóng player; nút thử
lưu lại không làm đổi trạng thái phát. Ghi bù giữ thời điểm hoạt động ban đầu,
không ghi đè dữ liệu mới hơn và không âm thầm thay bản ghi hỏng. Dữ liệu còn chờ
trong bộ nhớ vẫn có thể mất nếu hệ điều hành đóng tiến trình trước khi storage
phục hồi. App chặn xuất/nhập bản sao cho đến khi các mốc nghe đó đã được lưu.

### Audio nhiều phần, nghe liên tiếp và màn hình khóa

Một bài kinh có thể gồm nhiều tệp MP3. App đưa các phần còn lại vào
[`AudioPlaylist` của Expo](https://docs.expo.dev/versions/latest/sdk/audio/#useaudioplaylistoptions):
`AVQueuePlayer` trên iOS và playlist ExoPlayer trên Android tự chuyển sang phần
kế tiếp. Việc chuyển phần không chờ callback JavaScript tạo player mới. App dùng
chỉ số phần và thời gian trong phần để tính một mốc cộng dồn cho cả bài; khi tua
qua ranh giới phần, app mở đúng phần và giữ các phần sau trong hàng đợi native.
MP3 và metadata vẫn lấy nguyên từ nguồn web, không ghép hay tạo bản thu khác.

| Điều khiển | Phạm vi thời gian |
| --- | --- |
| Đồng hồ, thanh tua và nút tua trong app | Cả bài kinh, cộng dồn các phần |
| Đồng hồ, thanh tua và nút tua trên màn hình khóa | Tệp MP3 đang phát; metadata ghi `Phần N/M` khi bài có nhiều phần |

Vì vậy, đồng hồ màn hình khóa có thể trở về đầu khi sang phần mới; tiến độ cả bài
trong app vẫn tăng liên tục. Dùng thanh tua trong app để chọn một mốc ở phần khác.
Khi hết bài cuối cùng, app lưu trạng thái hoàn tất rồi giải phóng player và điều
khiển màn hình khóa. Chọn phát lại trong app để bắt đầu từ mốc mặc định của bản
nghe, thường là đầu kinh văn; thao tác chọn mốc `0` vẫn phát phần tóm tắt nếu có.

**Tự chuyển bài** dùng playlist JSON từ website, giữ đúng bản nghe đã chọn và dừng
ở bài đầu tiên không có bản đó; app không tự đổi giọng. Công tắc trong player lưu
trên thiết bị. Tắt sẽ dừng ở cuối bài hiện tại; bật lại sau khi bài kết thúc sẽ
tiếp tục bài kế tiếp. Nút `Bài trước` quay về bài vừa nghe và khôi phục mốc đã lưu;
`Bài kế tiếp` lưu mốc hiện tại rồi chuyển sang bài trong cùng playlist. Hai nút
không nhảy qua chỗ trống của một bản nghe. Mỗi MP3 và playlist hiện hành đều cần
Internet; chuyển giữa hai bài có thể có một khoảng nạp mạng. Nếu playlist trực tuyến
không mở được, app vẫn thử phát bài đã chọn nhưng tắt điều khiển bài trước / kế.

**Dừng nghe** lưu mốc gần nhất và giải phóng player ngay; nếu chưa ghi được, app
vẫn giữ và hiển thị mốc đang chờ lưu. Thanh tua nhận cả thao tác kéo và điều chỉnh
từ TalkBack hoặc bàn phím.

Luồng thực thi nằm ở [`usePlayback.ts`](../apps/mobile/src/usePlayback.ts),
[`playback-core.ts`](../apps/mobile/src/playback-core.ts) và
[`playlist-clock.ts`](../apps/mobile/src/playlist-clock.ts). Mỗi phiên tải hoặc
tua mới vô hiệu hóa callback cũ; player native được `release()` khi không còn
dùng. Tốc độ người nghe chọn được áp dụng lại sau khi native báo phát tiếp từ một
lần gián đoạn.

### Giới hạn cần kiểm tra trên thiết bị

Các test tự động kiểm tra trạng thái, ánh xạ thời gian, lưu tiến độ và lỗi cạnh
tranh; chúng không chứng minh âm thanh chạy đúng khi điện thoại bị khóa. Cần
development build trên iOS và Android để xác nhận phát nền, chuyển phần, chuyển
bài, cuộc gọi, Bluetooth và điều khiển màn hình khóa.

Nếu iOS khởi động lại dịch vụ media, playlist của Expo SDK 58 chưa có đường tự
khôi phục tương đương player đơn. Có thể cần mở app và thử phát lại; không cam
kết tự tiếp tục trong trường hợp này. Khi mất mạng hoặc phần tiếp theo không tải
xong, app báo lỗi để thử lại, giữ mốc đã lưu. Khoảng chờ lỗi là 30 giây khi
JavaScript đang được hệ điều hành cho chạy. Nếu hệ điều hành treo JavaScript hoặc
dừng tiến trình, việc cập nhật SQLite phải chờ app chạy lại; chu kỳ ghi 5 giây
không phải bảo đảm chỉ mất tối đa 5 giây tiến độ sau mọi kiểu ngắt.

### Phạm vi dữ liệu và quyền riêng tư

- Tiến độ, dấu trang và ghi chú nằm trong vùng dữ liệu của app; không có tài khoản
  hoặc đồng bộ giữa các thiết bị. Ghi chú chỉ được chia sẻ khi người dùng tự xuất bản sao lưu.
- Đóng và mở lại app vẫn giữ dữ liệu. Gỡ app hoặc xóa dữ liệu ứng dụng có thể làm
  mất lịch sử. Không coi sao lưu tự động của hệ điều hành là một cam kết khôi phục.
- JSON kinh văn, mục lục và tìm kiếm nằm trong gói cài đặt rồi được lưu ở vùng dữ
  liệu riêng của ứng dụng. Đọc và tìm kiếm hoạt động khi bật chế độ máy bay.
- Không đóng gói lớp tham khảo có license `NOASSERTION`; `vietnamese-current` vì
  vậy không có trong reader ngoại tuyến. Legacy HTML không phải JSON store layer.
- MP3 và ảnh minh họa không nằm trong gói. Audio cần mạng; reader ngoại tuyến
  không tải website và không dùng Google Analytics. Dữ liệu duy nhất app tự gửi ra ngoài
  là thống kê sử dụng ẩn danh bên dưới (mặc định bật, tắt được); khi không có mạng
  các sự kiện nằm trong hàng đợi trên máy và gửi sau.
- App không xin quyền microphone. Nó chỉ phát audio hiện có.
- Thống kê sử dụng ẩn danh **mặc định bật**, có công tắc tắt (quyết định của chủ dự án
  ngày 2026-12-19, xem [telemetry-default-on-decision-2026-12-19.md](telemetry-default-on-decision-2026-12-19.md)).
  Bản dựng có cấu hình bắt đầu gửi từ lần mở đầu tiên, không hỏi trước; công tắc
  "Chia sẻ thống kê sử dụng ẩn danh" nằm ở Cài đặt của app (`apps/mobile/src/telemetry*.ts`,
  dùng chung `src/lib/telemetry/`). Tắt sẽ xóa mã cài đặt và hàng đợi chưa gửi, rồi giữ
  trạng thái tắt qua các lần mở app. Bản dựng không có cấu hình không gửi gì và không hiện công tắc.
  App chỉ gửi vòng đời phiên và hai sự kiện `feature_used` (`audio_play`, `search`); không gửi
  nội dung bạn đọc hay tìm, địa chỉ trang, mã bài kinh hay tên bản audio.
- Cấu hình nằm ở biến môi trường lúc dựng, không commit: `EXPO_PUBLIC_TELEMETRY_ENDPOINT`
  (URL gốc HTTPS, ví dụ `https://telemetry.runlumi.app`), `EXPO_PUBLIC_TELEMETRY_KEY`
  (base64url của khóa 32 byte, đúng 43 ký tự) và `EXPO_PUBLIC_TELEMETRY_KID` (mặc định `v1`).
  Đây là khóa client công khai, chỉ dùng để mã hóa sự kiện, không phải secret của dịch vụ.
  Bản EAS đọc chúng từ biến môi trường EAS (môi trường `production` và `preview`, tạo bằng
  `eas env:create`, không in giá trị); bản dựng local đọc từ shell chạy `expo prebuild` hoặc
  bước đóng gói Gradle/Xcode. Workflow `mobile-preview.yml` cố ý không nhận chúng: bài smoke
  trên emulator sẽ tạo sự kiện thật cho mỗi lần chạy CI.
- App báo cáo dưới app id `io.github.streamentry.kinhtangpali` và môi trường `production`;
  bản preview (`.preview`) báo `staging`, bản dev client báo `development`. Website báo dưới
  app id riêng `io.github.streamentry.kinhtangpali.web`, môi trường `production`.
- Mã hóa AES-GCM dùng `@noble/ciphers` vì Hermes không có WebCrypto; số ngẫu nhiên lấy từ
  `expo-crypto` (module native, **cần dựng lại binary**: gói JS chạy trên binary cũ không có
  module này vẫn mở được nhưng không gửi gì). Chưa thử trên thiết bị thật. Mã cài đặt nằm trong
  cơ sở dữ liệu tiến độ nên đi theo bản sao lưu của hệ điều hành; khôi phục sang máy khác có thể
  làm hai máy dùng chung một mã.
- Khai báo cửa hàng phải khớp trang quyền riêng tư. Apple App Privacy: "Data Not Linked to You":
  Usage Data (Product Interaction) và Identifiers (Device ID); không dùng để theo dõi. Google Play
  Data safety: App activity (App interactions) và Device or other IDs; có thu thập, không chia sẻ,
  mã hóa khi truyền. `app.config.ts` có `ios.privacyManifests` tương ứng. Form App Privacy và
  Data safety làm tay trong App Store Connect / Play Console.
- Cấu hình website (`PUBLIC_TELEMETRY_*`, từ secret `TELEMETRY_*` trong GitHub Actions) và app
  cùng lúc: trang quyền riêng tư chỉ có phần mô tả khi bản dựng website có cấu hình, và chỉ bản
  dựng website có cấu hình mới gửi.

### Chia sẻ và lời nhắc hằng ngày

- Chia sẻ ứng dụng mở trang chọn liên kết App Store hoặc Google Play. Chia sẻ một
  bài kinh hoặc bản audio chỉ gửi URL công khai của bài; bản audio kèm tên phiên
  bản. Không gửi tiến độ, ghi chú hay dữ liệu cá nhân qua nút chia sẻ này.
- Ghi chú vẫn riêng tư trên máy. Chỉ tệp sao lưu do người dùng chủ động xuất mới
  có nội dung ghi chú.
- Lời nhắc mặc định tắt. Khi bật, người đọc chọn một giờ địa phương (07:30, 12:30
  hoặc 20:30); app lên lịch thông báo cục bộ, không dùng thông báo đẩy từ máy chủ
  và không gửi dữ liệu ra mạng. Hệ điều hành giao thông báo theo cơ chế best-effort,
  không phải báo thức chính xác.
- Nội dung lời nhắc theo ngôn ngữ giao diện. Chạm vào lời nhắc mở bài nghe gần nhất;
  nếu chưa có lịch sử nghe, app mở gợi ý đọc hôm nay. App không tự phát audio —
  người đọc chọn nghe sau khi mở bài. Cài đặt lời nhắc không nằm trong bản sao lưu.

### Sao lưu thủ công

App có thể xuất tiến độ, dấu trang và ghi chú thành tệp JSON qua bảng chia sẻ của hệ
điều hành, rồi nhập lại từ tệp do người dùng chọn. Bản sao lưu chứa địa chỉ bài, tiêu
đề, vị trí đọc/nghe, nội dung ghi chú và thời điểm lưu; không chứa kinh văn hoặc MP3.
Người dùng chọn nơi giữ tệp và người nhận; app không tải bản sao lưu lên dịch vụ.

Trước khi xuất, app chụp segment đang đọc và ghi mốc nghe hiện tại. Nếu hệ điều
hành dừng ứng dụng trước khi thao tác chụp hoàn tất, bản sao vẫn chứa vị trí gần
nhất đã ghi vào SQLite.

Khi nhập, app ghi và dừng phiên audio, chụp vị trí segment rồi đóng reader trước
khi gộp dữ liệu. Callback đến muộn từ player hoặc màn hình cũ không được ghi đè
vị trí vừa nhập. Mở lại bài nạp tiến độ từ SQLite.

Khi nhập, app kiểm tra định dạng, phiên bản và website của mọi bản ghi trước khi
ghi. Bản ghi mới hơn được gộp trong một transaction; tệp lỗi không được nhập một
phần. Dấu trang hoặc ghi chú đã xóa có thể xuất hiện lại nếu nhập bản sao lưu cũ còn
chứa chúng: đây là khôi phục dữ liệu, không phải giao thức đồng bộ có lịch sử xóa.
Xuất một bản mới trước khi đổi thiết bị hoặc gỡ app.

## Build app

1. Sync các nguồn đã pin, rồi chạy `npm run mobile:database` từ gốc repository.
2. Tại `apps/mobile`, chạy typecheck, test, Expo export và prebuild.
3. Build IPA/AAB sau khi JSON database được sinh. Gói ZIP là asset của binary và
   không được commit vào git.
4. Khi nội dung nguồn thay đổi, tạo lại DB bằng `composeDocument()` và
   `playlistTracks()`; không sửa tay JSON đã sinh.

### APK Android để dùng thử

Workflow [`Android preview`](../.github/workflows/mobile-preview.yml) dựng APK
độc lập khi code native thay đổi hoặc khi chạy thủ công từ trang Actions. Không
cần tài khoản Expo, signing của chủ ứng dụng hay Metro. Workflow tạo native
project từ app config, compile biến thể release, kiểm tra bundle JavaScript,
package, quyền và chữ ký, rồi cài APK lên Android emulator để kiểm tra khởi động
và điều hướng native. Chỉ khi các bước đó thành công mới upload APK.

1. Mở [Android preview trong Actions](https://github.com/streamentry/kinh-tang-pali/actions/workflows/mobile-preview.yml).
2. Chọn lần chạy thành công trên commit muốn thử, tải artifact
   `kinh-tang-pali-android-preview-<commit>` và giải nén.
3. Đối chiếu `build.json` và `SHA256SUMS`, rồi cài
   `kinh-tang-pali-preview.apk` trên Android. Artifact giữ 30 ngày; có thể chạy
   workflow lại khi hết hạn.

Bản này có tên **Kinh Tạng Pāli Preview**, package
`io.github.streamentry.kinhtangpali.preview`, chạy trên ARM64 hoặc x86_64 và
dùng **debug key công khai của template Expo**. Đây là bản thử nghiệm, chưa phải
bản phát hành qua cửa hàng. Nó có vùng dữ liệu riêng, không ghi đè app production.
Xuất bản sao JSON trước khi gỡ bản thử hoặc chuyển sang package/chữ ký khác;
nhập bản sao trong app mới để chuyển tiến độ. APK có reader ngoại tuyến; audio
vẫn cần mạng.

Để dựng cùng loại APK trên máy đã có JDK 21 và Android SDK:

```bash
# Tại apps/mobile; biến preview phải giữ cho cả prebuild và Gradle.
export EXPO_PUBLIC_APP_VARIANT=preview
npx expo prebuild --platform android --no-install
cd android
./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64
cd ..
python3 scripts/verify-android-preview.py
```

Script kiểm tra ghi APK, checksum và metadata vào `apps/mobile/build/preview/`.
Emulator smoke test lưu ảnh màn hình, cây accessibility và log trong artifact
riêng. Nó không chứng minh phát nền trên điện thoại thật, TalkBack hay Bluetooth.

### Dựng bằng EAS

Chạy EAS từ `apps/mobile`, nơi đặt `eas.json`. Các profile gồm `development`
(dev client), `preview` (bản cài nội bộ; Android APK) và `production`. Cần kết nối
dự án với tài khoản Expo và cấu hình signing của chủ ứng dụng trước khi dựng.
Profile `preview` chọn package riêng như workflow Android; EAS có thể dùng khóa
signing khác nên không mặc định cập nhật đè lên APK của Actions. Giữ bản sao tiến
độ trước khi đổi loại bản cài.

```bash
# Chạy tại apps/mobile sau khi đăng nhập Expo và liên kết dự án.
npx eas-cli build --platform android --profile preview
npx eas-cli build --platform ios --profile production
```

File [`.easignore`](../.easignore) đặt ở **gốc Git repository**. EAS đọc nó thay
cho mọi `.gitignore`, kể cả khi lệnh chạy trong `apps/mobile`. Allowlist giữ app,
JSON DB ZIP đã sinh, `src/lib`, registry thiết kế và notice; loại corpus nguồn,
ảnh bìa web, MP3, dependency và kết quả build. Tệp JSON đã bung bị loại khỏi archive
EAS rồi được tạo lại bằng hook sau prebuild. Giữ các import dùng chung ngoài thư
mục app; không đặt `EAS_PROJECT_ROOT=apps/mobile` để cắt chúng khỏi archive.

Trước khi chạy `eas build`, từ gốc repository hãy chạy `npm run source:sync:manifest`
và `npm run mobile:database`. Inspect archive phải có
`apps/mobile/assets/offline/text-database.zip`, hình nhận diện cần cho app config, và
không có `apps/mobile/src/offline-data/`, ảnh/MP3 hay corpus nguồn.

Sau khi đăng nhập Expo, kiểm tra archive trước lần dựng đầu tiên:

```bash
npx eas-cli build:inspect --platform android --stage archive --output ../../tmp/eas-archive
```

Lệnh inspect không bắt đầu cloud build. Thư mục output cần chưa tồn tại. Kiểm tra
archive còn `apps/mobile/package-lock.json`, JSON DB ZIP, `src/lib/native`,
`src/lib/audio`, `source/design-tokens.json`, `source/brand-mark.json` và hình Buddha;
không có JSON đã bung, `content`, ảnh bìa web, `.cache`, `node_modules` hoặc thông tin signing. Đây là thao tác cần thực hiện bằng
tài khoản phát hành, không phải bằng chứng đã được CI chạy.

## Tên ứng dụng và trang cửa hàng

Tên và nội dung trang cửa hàng theo từng ngôn ngữ nằm ở
[`apps/mobile/app-identity.json`](../apps/mobile/app-identity.json):

| Ngôn ngữ | Tên dưới biểu tượng | Tên trên App Store / Google Play |
| --- | --- | --- |
| Tiếng Việt (mặc định) | Kinh Nikaya | Nghe Kinh Phật - Kinh Nikaya |
| Tiếng Anh | Pali Canon | Pali Canon: Buddhist Suttas |

- **Tên dưới biểu tượng** đi theo ngôn ngữ của máy: `app.config.ts` sinh `locales`,
  prebuild ghi `InfoPlist.strings` (iOS) và `values-b+<lang>/strings.xml` (Android).
  Bản preview thêm chữ "Preview". Máy dùng ngôn ngữ khác: Android hiện tên mặc định
  tiếng Việt; iOS thường lấy bản tiếng Anh vì vùng phát triển của project là `en`.
- **Trang cửa hàng** (tên, phụ đề, từ khóa iOS, mô tả ngắn Google Play) được đẩy lên
  App Store Connect và Play Console từ đúng tệp này bằng `scripts/store_asc.py` và
  `scripts/store_play.py` (mục *Phát hành* bên dưới). Tên trên cửa hàng phải
  chứa tên dưới biểu tượng (Apple 2.3.8 chỉ yêu cầu "tương tự"; người biên tập chọn
  "chứa" ngày 2026-12-09 để tên cửa hàng mở đầu bằng cụm từ được tìm nhiều); `tests/unit/mobile-app-identity.test.ts` kiểm
  điều đó cùng giới hạn ký tự (30 / 30 / 100 / 80) và chuẩn NFC.
- Tên trên App Store chỉ đổi được khi nộp phiên bản mới, nên chốt trước lần nộp đầu.
- Không đưa tên dịch giả bên thứ ba vào từ khóa: bản của họ chỉ là tầng tham khảo.

## Phát hành lên App Store và Google Play

- **Số phiên bản** chỉ khai ở `version` trong `app-identity.json`; `app.config.ts`
  và dòng phiên bản trong phần Cài đặt của app đọc từ đó. **Số build** truyền qua
  `APP_BUILD_NUMBER`, mỗi lần nộp phải lớn hơn lần trước trên cả hai cửa hàng.
- Build có chữ ký dựng trên máy: `scripts/release-ios.sh` (Xcode, chữ ký phân phối của
  team trong `app.config.ts`) và `scripts/release-android.sh` (AAB ký bằng upload key;
  Google ký lại bằng app signing key qua Play App Signing).
- Nếu keychain có nhiều chứng thư phân phối cùng tên, đặt `IOS_SIGNING_CERTIFICATE`
  thành SHA-1 của chứng thư nằm trong provisioning profile App Store. Mặc định theo
  tên có thể chọn nhầm chứng thư khác cùng team.
- Nếu macOS keychain có nhiều chứng thư phân phối cùng tên, đặt
  `IOS_SIGNING_CERTIFICATE` thành SHA-1 của chứng thư nằm trong provisioning profile.
  Script mặc định chọn theo tên `iPhone Distribution`, có thể không khớp profile.
- Khóa API và upload key nằm **ngoài repo**. Với Android, `store.env` chứa quyền gọi Play API;
  `signing.env` riêng lấy từ bản sao lưu khóa chứa đường dẫn keystore và mật khẩu upload.
  Source `store.env` trước, rồi source `signing.env` để cấu hình chữ ký có hiệu lực.
  Giữ các tệp ở nơi riêng tư với quyền `0600` và thư mục `0700`. Không commit khóa, mật khẩu hay tệp môi trường.
- `store_asc.py` điền listing, giá (miễn phí), quốc gia, ảnh chụp và nộp duyệt;
  App Privacy không có API, khai trong App Store Connect. `store_play.py` đẩy listing,
  đồ họa, bundle và bản phát hành production; bản đầu tiên chỉ được để `draft` và gửi
  duyệt từ Play Console. Các khai báo App content của Play cũng làm trong Console.
- Khi thay một build đang chờ duyệt, chỉ chạy
  `python3 scripts/store_asc.py replace-review <old-build> <new-build>` sau khi build mới
  ở trạng thái `VALID`. Lệnh kiểm tra đúng phiên bản và build, rồi gỡ đúng item đang chờ.
- `AudioPlayer.playbackRate` của expo-audio trên iOS không gán được; dùng `setPlaybackRate`.
- Website native bridge vẫn có test riêng cho các client web khác; app reader không
  dùng WebView hay bridge để mở văn bản.

## Kiểm tra trước khi phát hành

Tại gốc repository, tạo lại JSON database từ các nguồn đã pin:

```bash
npm run source:sync:manifest
npm run mobile:database
```

Tại `apps/mobile`:

```bash
npm run typecheck
npm test
npx expo install --check
npm run assets -- --check
npm run export
npx expo prebuild --no-install
```

Workflow [`Mobile`](../.github/workflows/mobile.yml) sinh JSON database, chạy app
tests, export bundle iOS/Android và tạo native project. Nó không build binary có
chữ ký hay kiểm chứng âm thanh nền. Workflow `Android preview` cài APK độc lập vào
emulator để kiểm tra reader, tìm kiếm, dấu trang và tiến độ ngoại tuyến.

Các thay đổi website vẫn qua CI hiện có: sync nguồn, `npm run validate`, `npm test`,
`npm run check`, `npm run design:check`, `npm run build`, `npm run seo:check` và
`npm run reading:check`. Mobile reader không thay các cổng chất lượng nội dung.

### Kiểm tra trên thiết bị thật

Ghi OS, model thiết bị và commit app trên cả iOS lẫn Android. Đánh dấu chưa kiểm
tra nếu chưa có thiết bị.

| Luồng | Kết quả cần quan sát |
| --- | --- |
| Cài mới khi bật chế độ máy bay | Không có màn hình tải/giải nén; mục lục và MN1 mở ngay không cần mạng |
| Chọn cả năm bộ kinh khi ngoại tuyến | Mỗi bộ có mục lục; Pāli, English có sẵn và Việt 2026 giữ đúng UID/segment |
| Tìm từ tiếng Việt có dấu và thuật ngữ Pāli | Kết quả tìm đúng bài, không yêu cầu kết nối |
| Mở Việt hiện hành chưa có license phân phối | Tab bị khóa, lý do được nêu; không có nội dung TMC trong database ngoại tuyến |
| Đọc bài dài, đổi lớp/cỡ chữ, rời bài rồi mở lại | Vị trí segment và lớp được giữ đúng sau khi force-stop |
| Đánh dấu bài khi ngoại tuyến rồi khởi động lại | Dấu trang vẫn mở đúng bài |
| Xuất/nhập tiến độ và thử JSON lỗi | Dữ liệu mới hơn được giữ; lỗi không xóa hoặc nhập một phần |
| Tắt mạng, bấm Nghe | App báo rõ audio cần Internet; vị trí và reader vẫn dùng được |
| Phát playlist, dùng Bài trước / Bài kế tiếp | Chỉ chuyển trong cùng bản nghe; vị trí của từng bài được lưu và khôi phục |
| Tắt/bật Tự chuyển bài | Bật thì chuyển cùng phiên bản; tắt thì dừng ở cuối bài; lựa chọn còn sau khi mở lại |
| Tự chuyển bài khi app chạy nền hoặc màn hình khóa | Bài kế trong cùng phiên bản bắt đầu; lock-screen metadata đổi theo bài |
| Nghe tiếp sau đổi bài hoặc phần MP3 | Đúng phiên bản, mốc mới mặc định, đồng hồ cộng dồn và lock-screen controls đúng |
| Ngắt tai nghe / Bluetooth hoặc nhận cuộc gọi | Không phát bất ngờ; tốc độ người nghe chọn được giữ lại |
| VoiceOver / TalkBack, chữ lớn | Tab, switch, segment và nút phát có nhãn; chữ tiếng Việt/Pāli không bị cắt |

Trên web, tiếp tục kiểm tra layout/reader theo ma trận trong [`DESIGN.md`](../DESIGN.md).

## Tài liệu nền tảng

- [Expo CLI: export khác với compile native binary](https://docs.expo.dev/more/expo-cli/)
- [Development builds](https://docs.expo.dev/develop/development-builds/introduction/)
- [Expo Audio và background playback](https://docs.expo.dev/versions/latest/sdk/audio/)
- [Expo SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/)
- [EAS trong monorepo](https://docs.expo.dev/build-reference/build-with-monorepos/)
- [Vị trí và quy tắc `.easignore`](https://docs.expo.dev/build-reference/easignore/)
