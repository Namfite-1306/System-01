# Research Studio

## Bản tin cá nhân hóa và Telegram

Trang chính là **Bản tin của bạn**. Mỗi tài khoản chọn chủ đề, từ khóa Việt Anh Trung,
từ khóa tìm repo GitHub, nội dung loại trừ và mô tả công việc để xếp hạng tin.
Kết quả được lọc theo độ mới rồi xếp theo độ khớp, tuổi tin và từ khóa công việc.
Mỗi dòng truy vấn dùng phép AND giữa các từ. Các dòng và các chủ đề dùng phép OR.
Nguồn đọc chính là tiếng Việt, tiếng Anh và tiếng Trung. Truy vấn luân phiên qua
các lượt chạy để giới hạn thời gian xử lý. Repo GitHub được tìm qua REST Search API,
lọc repo công khai tạo trong 30 ngày gần đây, loại fork và repo đã lưu trữ.

### Bật trên bản web

1. Chạy `supabase/004_personalized_news.sql` trong SQL Editor ở chế độ **Database**.
   Migration tạo sở thích riêng, liên kết Telegram, hàng đợi gửi, cache dịch và
   khóa worker. Client chỉ đọc các lượt gửi của mình. Chỉ service role xác nhận
   liên kết, claim hàng đợi và ghi trạng thái gửi.
2. Thêm `TELEGRAM_BOT_TOKEN` vào Vercel Environment Variables khi có bot.
   Đặt `PUBLIC_APP_URL=https://system-01-topaz.vercel.app`.
   Webhook dùng `TELEGRAM_WEBHOOK_SECRET`, có thể dùng `CRON_SECRET` nếu chưa đặt
   biến riêng. Bot token và service-role key được dùng phía máy chủ.
3. Đăng nhập web, lưu sở thích, chọn **Kết nối Telegram**, mở liên kết và nhấn
   **Start** trong cuộc chat riêng. Mã liên kết có thời hạn 10 phút và dùng một lần.
   Quay lại web để bật gửi tin. Gửi `/stop` hoặc chọn Ngắt kết nối để dừng.
4. Mỗi tin có tiêu đề và mô tả ngắn bằng cả Việt và Anh, thời gian và link nguồn.
   Nếu có `OPENAI_API_KEY`, dùng model đã cấu hình để dịch và rút gọn từ dữ liệu
   nguồn. Khi thiếu key, dùng MyMemory cho các trích đoạn ngắn. Lỗi dịch giữ tin
   trong hàng đợi và hiển thị trạng thái. Lượt gửi không rõ Telegram đã nhận hay
   chưa được giữ ở trạng thái cần kiểm tra. Người dùng có thể xác nhận thử lại.
5. Chọn giới hạn tin mỗi lượt và trong 24 giờ. Chọn **Quét nguồn ngay** để lấy tin
   theo sở thích, hoặc **Gửi tin phù hợp ngay** sau khi liên kết và bật nhận tin.

Thông báo repo GitHub có ba mục **Tên / Làm gì / Lĩnh vực**, kèm bản tiếng Anh
**Name / What it does / Field**. Tên `owner/repository` giữ nguyên. Mô tả riêng và
topics được lưu từ GitHub để phần mục đích không bị trộn chuỗi tag. Khi không có
AI, lĩnh vực được suy ra từ topics và từ khóa nguồn; thiếu bằng chứng thì ghi
chưa xác định. Repo đã lưu từ trước vẫn hiển thị theo bố cục mới, dùng metadata
cũ nếu chưa được thu thập lại. Tin đã gửi không tự sửa và không tự gửi lại.

### Thêm người dùng

Trên bản Vercel, **ID UUID do Supabase Auth cấp** là danh tính chính thức.
Email dùng đăng nhập, tên hiển thị có thể trùng và đổi được. BE xác minh access
token bằng `auth.getUser()`, lấy owner_id từ kết quả này; không nhận owner_id,
role hoặc ID tài khoản từ form. `GET /api/me` trả thông tin đã xác minh;
`PATCH /api/me` chỉ cho đổi tên hiển thị và lưu vào profile riêng dưới RLS.
Tên, email và mã tài khoản xuất hiện ở mục Tài khoản của bạn trên trang chính.
Khi đổi tài khoản/đăng xuất, FE xóa bản nháp phiên của tài khoản cũ và tải lại
không gian; hai người dùng trên cùng trình duyệt không dùng chung bản nháp phiên.

Trước khi mở cho người khác, chạy `supabase/007_multi_user_delivery.sql` sau 006.
Migration bổ sung chỉ mục và ưu tiên người được gửi ít gần đây nhất để hàng đợi
luân phiên giữa các tài khoản. Mỗi chủ sở hữu vẫn chỉ có một tin đang xử lý,
tuân hạn mức và trạng thái liên kết riêng. Đăng ký mới có ô tên hiển thị và luồng
xác nhận email. Bản local vẫn là chế độ một người dùng; chia sẻ bản Vercel có Auth.

Mỗi người đăng ký tài khoản riêng trên web, chọn chủ đề/từ khóa, loại trừ, mô tả
công việc và giờ nhận của mình. Người có nhu cầu ngoài các chủ đề mẫu có thể dùng
từ khóa riêng theo từng ngôn ngữ và lệnh `/field <từ khóa>`. Bỏ các chủ đề và từ
khóa GitHub mặc định nếu không muốn nhận các nhóm đó.
Mỗi người chọn Kết nối Telegram trong tài khoản của họ và dùng liên kết Start
riêng để ghép chat cá nhân. Mọi người dùng chung bot hiện tại; không cần tạo bot
hay cung cấp token riêng. Một chat Telegram liên kết với một tài khoản web.
RLS giới hạn đọc/ghi sở thích và lịch sử theo owner_id, webhook tra chủ sở hữu
từ chat_id. Các nút nhóm tin trong `/capnhat` dùng chung cho mọi người, còn sở
thích và lịch tự động vẫn riêng. Hạn mức nguồn, dịch và năng lực worker được
chia sẻ, nên nhiều tài khoản có thể phải chờ thêm lượt xử lý.

### Nút và lệnh Telegram

Chạy thêm `supabase/006_telegram_commands.sql` sau migration 004, trước khi deploy
code mới. Migration thêm hàng đợi yêu cầu bot, chống xử lý lặp update và hỗ trợ gửi
theo yêu cầu khi lịch tự động đang tạm tắt. Giữ lịch Cron 005 đã cấu hình.
Sau khi deploy, gửi `/start` trong cuộc chat đã liên kết để hiện bàn phím và menu lệnh.
Telegram đăng ký tên lệnh bằng chữ thường; bot cũng nhận `/Start`, `/Capnhat`,
`/Settime` và `/Field` khi người dùng gõ trực tiếp.

| Lệnh | Hành vi |
| --- | --- |
| `/start` | Hiện các nút điều khiển và cấu hình hiện tại. Tài khoản chưa liên kết được hướng dẫn mở web. |
| `/capnhat` | Hiện ba nút Kinh tế và thế giới, Tin tức công nghệ, Repo và kiến thức công nghệ mới. Chọn nhóm để quét và gửi ngay, vẫn tuân hạn mức 24 giờ. |
| `/settime` | Hiện giờ mẫu và chờ nhập giờ. `/settime 07:00,12:00,18:00` đặt tối đa 4 giờ mỗi ngày theo Việt Nam UTC+7. |
| `/settime off` | Trở lại khoảng cách giữa các lượt đã chọn trên web. |
| `/field` | Chọn Thế giới, AI, Công nghệ, Kinh tế hoặc nhập từ khóa riêng, ví dụ `/field quản lý dự án`. Lấy một lượt riêng và giữ sở thích thường ngày. |
| `/stop` | Ngắt liên kết và tắt tự động, liên kết lại trên web để dùng tiếp. |

Giờ cố định được lưu vào `settings.receive_times`. Khi có giờ cố định, chúng thay
cho `interval_minutes`; lưu sở thích trên web vẫn giữ lịch do Telegram đặt.
Cron đầu mỗi giờ xét các mốc đã tới, nên không đảm bảo gửi đúng phút đã đặt.
Gửi `/start` để xem lịch đang có hiệu lực. Bot có nút màu xanh lá/xanh dương trên
client hỗ trợ `KeyboardButton.style`; màu chữ và màu nền tin nhắn do Telegram quản lý.
Tiêu đề được in đậm, mỗi ngôn ngữ có cờ riêng, nguồn và giờ bài viết dùng UTC+7.

Menu cập nhật nhận cả `/capnhat 1`, `/capnhat 2`, `/capnhat 3` tương ứng ba nhóm.
Nhóm kinh tế/thế giới không tìm repo. Nhóm tin công nghệ lọc các bài có dấu hiệu
hướng dẫn/nghiên cứu và repo sang nhóm kiến thức. Nhóm kiến thức ưu tiên truy vấn
GitHub cùng các từ khóa hướng dẫn, paper, harness, framework và nguồn arXiv AI.
Phân loại dựa trên metadata và từ khóa, nên có thể còn nhầm các bài có nội dung
hỗn hợp. Các lượt chọn nhóm không thay đổi sở thích và lịch nhận tự động đã lưu.

Yêu cầu lấy tin được ghi bền vững trước khi phản hồi webhook. Vercel dùng `waitUntil`
để xử lý ngay; nếu chưa bắt đầu được, Cron sẽ xử lý yêu cầu còn chờ. Mỗi tài khoản
có tối đa một yêu cầu đang chờ/chạy và tối thiểu 30 giây giữa các yêu cầu. Khi worker
bị gián đoạn, các bài đã vào hàng đợi vẫn được xử lý; yêu cầu chưa hoàn tất có thể
gửi lại bằng `/capnhat` mà không gửi lại bài cũ.

### Lịch chạy máy chủ

Để quét vào đầu mỗi giờ (`0 * * * *`), thêm hai secret
`system01_app_url` và `system01_cron_secret` trong Supabase Vault, dùng URL web và
giá trị CRON_SECRET của Vercel. Sau đó chạy `supabase/005_news_schedule.sql`.
Worker dùng khóa để tránh hai lượt chạy chồng nhau. Worker đọc các đăng ký đến hạn
theo từng trang 100 tài khoản, không còn giới hạn tổng 100 tài khoản/lượt. Khi hết
ngân sách thời gian, báo cáo trả `deferred` và ghi log số đăng ký còn chờ lượt sau.
Mỗi lượt tối đa 8 truy vấn Google News hoặc GitHub và 10 lượt gửi trong thời gian còn lại. Lượt gửi mới ở trạng thái chờ được xử lý tiếp trong các lần chạy sau.
Tần suất nhận thực tế phụ thuộc lịch worker, số tài khoản, thời gian dịch và hạn mức.
Lịch nhận được tính từ đầu giờ Cron kích hoạt, không cộng thêm thời gian thu thập.
Khoảng 60/360/1440 phút tương ứng 1/6/24 giờ. Giá trị cũ 15 hoặc 30 phút được
quy đổi thành 60 phút; giờ nhận cố định chỉ nhận HH:00 (ví dụ 07:00, 18:00, UTC+7).
Yêu cầu Telegram còn chờ được xử lý trước, tối đa 60 giây; tin vào hàng đợi gửi chung
để phần thu thập và gửi định kỳ vẫn chạy. Toàn bộ lượt giới hạn 270 giây.
Ở local, `INGEST_INTERVAL_MINUTES=0` tắt lịch; bất kỳ giá trị >=15 (kể cả 15, 30,
360) đều bật chu kỳ **mỗi giờ vào phút 00** khi Node đang chạy. Đây là ngưỡng bật
lịch cũ để tương thích, không phải khoảng thời gian thực tế.

### Đổi lịch đã cài sang mỗi giờ

Chạy `supabase/008_hourly_news_schedule.sql` trong SQL Editor ở chế độ Database.
Script đổi job `system01-personal-news` sang `0 * * * *`, bật active và giữ nguyên
URL, command cùng các Vault secret. Không cần tạo lại secret. Múi giờ Việt Nam
lệch UTC đúng 7 giờ nên phút 00 của UTC cũng là phút 00 ở Việt Nam.
Web tự đọc lại danh sách ở đầu giờ, tiếp tục kiểm tra đến phút 06 để chờ worker
hoàn tất, và đọc lại khi người dùng quay lại tab. Chỉ danh sách tin, báo cáo nguồn
và lịch sử gửi được thay, các form đang nhập được giữ nguyên. Việc làm mới FE
chỉ đọc dữ liệu và không kích hoạt quét nguồn mới. Báo cáo chọn thời điểm mới
nhất giữa quét riêng và quét nền. Lịch Telegram đã lưu vẫn riêng từng tài khoản;
job mỗi giờ chỉ xét và xử lý các mốc đã tới.

### Phạm vi và hướng nâng cấp

Nguồn đang dùng gồm RSS của Al Jazeera, Guardian, UN News, arXiv AI, OpenAI News,
GitHub Changelog, VnExpress Khoa học công nghệ, RTHK và Solidot, cùng các RSS kinh tế,
Google News Search và GitHub Search.
Chỉ thu tiêu đề, mô tả nguồn và metadata công khai. Màn hình hiển thị số truy vấn
đã quét, thời điểm và nguồn lỗi để kiểm tra độ phủ. Nguồn có thể giới hạn số bài,
trả lỗi hoặc cập nhật chậm. Bản tin được chọn theo cấu hình và hạn mức gửi.
Mỗi lần xếp hạng xét tối đa 2.000 bài mới nhất trong khoảng thời gian đã chọn.
Giao diện báo khi chạm giới hạn này. Mặc định lấy tin trong 48 giờ, nhận tối đa
5 tin mỗi lượt và 20 tin trong 24 giờ, có thể chỉnh trong sở thích.

Ưu tiên nâng cấp tiếp theo là nguồn địa phương và API tin có giấy phép để tăng
độ phủ, embedding đa ngôn ngữ để gom cùng sự kiện và hiểu sở thích theo nghĩa,
lọc ứng viên theo sở thích ngay trong database để vượt giới hạn 2.000 bài, và worker có hàng
đợi bền vững để tăng số truy vấn và lượt gửi. Tìm GitHub hiện tập trung repo mới,
việc theo dõi release hoặc cập nhật đáng kể của repo lâu năm cần bổ sung adapter.
Cache dịch dùng chung cho cùng nội dung để giảm chi phí. Dung lượng kho và cache
cần thêm chính sách lưu trữ theo thời gian khi vận hành lâu dài.

Tham khảo [Telegram Bot API](https://core.telegram.org/bots/api),
[GitHub Search API](https://docs.github.com/en/rest/search/search),
[Supabase Cron](https://supabase.com/docs/guides/cron).

## Triển khai Vercel và Supabase

Project Supabase dùng cho bản web là `https://ozxiphcwcgpwukffehlt.supabase.co`.
Địa chỉ Vercel là `https://system-01-topaz.vercel.app`.

1. Trong Supabase SQL Editor, chạy toàn bộ `supabase/003_multi_user.sql`.
   Bảng `research_feed_records` chứa tin RSS chung. Bảng `research_user_records`
   chứa bài lưu, case, bản nháp, hồ sơ và hệ sinh thái theo tài khoản.
   Chính sách RLS kiểm tra `owner_id = auth.uid()` cho đọc và ghi.
2. Trong Supabase Authentication → URL Configuration, đặt Site URL thành
   `https://system-01-topaz.vercel.app`. Thêm các Redirect URL
   `https://system-01-topaz.vercel.app/login.html` và
   `https://system-01-topaz.vercel.app/login.html?reset=1`.
   Bật Email provider. Đăng ký gửi email xác nhận. Cấu hình SMTP riêng và hạn mức
   gửi phù hợp khi mở đăng ký cho người dùng thật.
3. Trong Vercel, chọn Framework Preset **Other** và Root Directory là thư mục gốc
   của repository GitHub `Namfite-1306/System-01`. `vercel.json` khai báo build,
   đầu ra `dist`, API Node.js 24 và vùng Singapore. Lịch quét do Supabase Cron gọi.
4. URL Supabase và publishable key đã khai báo công khai trong `vercel.json`.
   Trong Environment Variables của Vercel, thêm `SUPABASE_SERVICE_ROLE_KEY`
   và `CRON_SECRET` cho Production để chạy lịch RSS. Lấy service_role JWT key ở
   Supabase Settings → API Keys → Legacy API Keys. Dùng một chuỗi bí mật ngẫu nhiên
   tối thiểu 32 ký tự cho CRON_SECRET. Bật các biến tương ứng cho Preview nếu cần thử cron.
   API của người dùng xác thực bằng Supabase Auth và truy cập database bằng JWT
   của chính người dùng. Service-role key dùng cho tác vụ RSS, liên kết Telegram
   và xử lý hàng đợi gửi phía máy chủ.
5. Commit và push từ VS Code. Vercel build bằng `npm run build`. Sau deploy,
   `/api/config` trả cấu hình công khai và trang `/login.html` cho đăng nhập,
   tạo tài khoản, đặt lại mật khẩu. `/api/health` yêu cầu phiên đăng nhập hợp lệ.
6. Lịch Supabase `0 * * * *` chạy ở đầu mỗi giờ Việt Nam, ví dụ 16:00, 17:00,
   18:00. Không còn lịch cron dự phòng Vercel để tránh quét thêm ngoài mốc giờ. Nút **Lấy tin mới** và tìm tin Internet
   chạy theo yêu cầu của người đang đăng nhập. Các tác vụ dùng `waitUntil`, tối đa
   300 giây trên cấu hình này. Tìm kiếm lớn có thể cần thử lại với ít ngôn ngữ
   hoặc khoảng thời gian ngắn hơn nếu chạm giới hạn.

Kiểm tra sau deploy bằng hai tài khoản riêng. Tài khoản A lưu tin, tạo case và
bản nháp, sau đó đăng nhập B để kiểm tra kho riêng của B. Trang `/portfolio/{id}`
chỉ lấy snapshot của bài đã bấm xác nhận xuất bản. Dữ liệu SQLite trên máy có thể
xuất JSON ở Nguồn & thiết lập. Việc chuyển dữ liệu đó vào tài khoản Supabase cần
một bước nhập dữ liệu riêng.

Tham khảo [Vercel Functions](https://vercel.com/docs/functions),
[Vercel Cron](https://vercel.com/docs/cron-jobs/usage-and-pricing) và
[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

Hệ thống nghiên cứu cá nhân chạy local: RSS → sự kiện → bản đồ liên kết → case → bài phân tích → PDF / portfolio.

## Chạy ngay trên máy này

Node.js 24 trở lên. Trong thư mục `research-studio`, chạy:

```powershell
npm ci
npm start
```

Mở http://127.0.0.1:4318. Hoặc chạy `start.ps1` trong PowerShell. Dừng bằng Ctrl+C. Không cần Supabase, n8n hoặc OpenAI để sử dụng luồng theo mẫu.

1. Bàn tin tức → **Lấy tin mới**. Bốn nguồn được cấu hình: BBC Business, BBC World, VnExpress Kinh doanh, VnExpress Thế giới.
2. Mở sự kiện để xem link nguồn, ngày đăng và chủ đề được nhận diện bằng từ khóa.
3. Dòng sự kiện / Bản đồ liên kết → khám phá các sự kiện cùng chủ đề; thêm quan hệ kèm bằng chứng khi cần.
4. **Tạo case** → chọn theo mẫu hoặc AI. Hồ sơ học tập chỉnh ở Nguồn & thiết lập.
5. **Bắt đầu phân tích** → viết, lưu bản nháp, xem trước, xuất PDF.
6. **Xuất bản local** → duyệt phiên bản hiện tại; bài xuất hiện ở Portfolio và `/portfolio/{id}`. Website portfolio hiện có chưa được thay đổi.

## Dữ liệu và chế độ vận hành

- SQLite lưu ở `data/research.sqlite`, không nằm trong Git. Dữ liệu còn sau khi khởi động lại. File `.env` local đã đặt lịch lấy RSS mỗi 60 phút; lịch chỉ chạy khi server và máy đang hoạt động.
- Bản sao JSON tải từ Nguồn & thiết lập. Chưa có chức năng restore JSON; để phục hồi SQLite, dừng server rồi khôi phục bản sao thư mục `data/`.
- Tin RSS là dữ liệu nguồn, chưa được xác minh độc lập. Chỉ lấy tiêu đề, mô tả RSS và URL. Không vượt paywall, không lấy toàn văn.
- `occurred_at` được giữ là null nếu ngày xảy ra chưa xác định. Timeline hiện dùng ngày đăng nguồn.
- Gom bài theo URL chuẩn hóa và tiêu đề chuẩn hóa giống nhau. Gom cùng sự kiện bằng ngữ nghĩa, vector search và trích xuất thực thể bằng AI chưa nằm trong MVP.
- Đồ thị dùng SVG tương tác. Nhấn một sự kiện để xem nguồn. “Cùng đề cập” là liên hệ từ khóa; giả thuyết, nhận định của nguồn và quan hệ được người dùng xác nhận có trạng thái riêng.
- Dữ liệu mẫu chỉ được thêm khi chọn **Thêm tình huống mẫu**, luôn gắn nhãn và tách khỏi đồ thị dữ liệu thật. Không gửi bài mẫu đến webhook portfolio ngoài.
- Case lưu bản sao nguồn và hồ sơ, cùng `cutoff_at`. Thay đổi tin hoặc hồ sơ sau đó không sửa đề cũ.
- Bài có revision; yêu cầu ghi đè phiên bản cũ bị từ chối. AI phản biện không thể gắn nhầm vào revision đã thay đổi.

## Cấu hình

`.env` được Git bỏ qua. Có thể sao chép `.env.example` rồi chỉnh các trường cần thiết. Không gửi key vào chat hoặc đặt vào JS frontend.

| Biến | Công dụng |
|---|---|
| `OPENAI_API_KEY` | Mở tạo case và phản biện AI |
| `OPENAI_MODEL` | Mặc định `gpt-4.1-mini`; đổi theo model được tài khoản cho phép |
| `INGEST_INTERVAL_MINUTES` | 0 = tắt, >=15 = quét đầu mỗi giờ khi server local đang chạy |
| `STUDIO_API_TOKEN` | Bearer token cho API; bắt buộc nếu mở server ra ngoài loopback |
| `HOST` / `PORT` | Mặc định `127.0.0.1` / `4318` |
| `PDF_FONT_PATH` | Font Unicode TTF; tự tìm Arial trên Windows và DejaVu trên Linux |
| `PORTFOLIO_WEBHOOK_URL` | Endpoint HTTPS nhận bài sau khi bạn duyệt xuất bản |
| `PORTFOLIO_WEBHOOK_TOKEN` | Bearer token phía máy chủ cho endpoint portfolio |

Khởi động lại server sau khi chỉnh `.env`. Chế độ theo mẫu hoạt động độc lập và không được gắn nhãn AI. API AI chưa được kiểm tra bằng tài khoản thật trong lần build này. `store:false` được gửi khi gọi Responses API; không nên diễn giải điều này là không có bất kỳ chính sách lưu giữ nào phía nhà cung cấp.

Để chạy một server suốt ngày, giữ tiến trình Node hoạt động hoặc dùng Docker với `restart: unless-stopped`. Lịch local không chạy khi máy tắt/ngủ. Không bật cả lịch local và n8n nếu không muốn lấy RSS hai lần.

## n8n local (tùy chọn)

Docker chưa được cài hoặc xác nhận trên máy trong lần build này. Đã chuẩn bị cấu hình và workflow, chưa chạy n8n thực tế.

1. Cài Docker Desktop từ nhà cung cấp, cấu hình `STUDIO_API_TOKEN` ngẫu nhiên trong `.env`.
2. Nếu server Node đang chiếm port 4318, dừng nó trước khi chạy stack Docker.
3. Chạy `docker compose up -d --build` trong thư mục này.
4. Mở http://localhost:5678 và hoàn tất thiết lập tài khoản n8n.
5. Import `workflows/01-collect-rss.json`. Tạo credential **Header Auth**: Name `Authorization`, Value `Bearer <STUDIO_API_TOKEN>`. Chọn credential tại HTTP Request node.
6. Chạy thử rồi publish/activate workflow. Lịch là mỗi giờ, múi giờ Asia/Ho_Chi_Minh. Workflow gọi `http://studio:4318/api/ingest`; API trả job id và xử lý nền, xem kết quả trên dashboard.
7. Workflow `02-create-case-api.json` cung cấp webhook tạo case. Cấu hình credential Header Auth riêng cho Webhook vào và credential studio cho HTTP Request ra. POST JSON `{"event_id":"...","mode":"template"}` hoặc `"ai"`. Response 202 chứa job id; kiểm tra `/api/jobs/{id}`.

Nếu chỉ chạy n8n trong Docker còn Node trên Windows, đổi host trong HTTP Request thành `http://host.docker.internal:4318`, đặt HOST phù hợp và token. Cấu hình firewall theo môi trường của bạn; không tắt kiểm tra token. Image n8n đã ghim `2.50.11` ([release chính thức](https://github.com/n8n-io/n8n/releases/tag/n8n%402.50.11)); bản này chưa được chạy trên máy hiện tại. Workflow JSON chưa được import/kiểm thử trên n8n thực tế.

## Quy trình làm việc

### Consulting và copywriting

Chọn **Consulting** hoặc **Copywriting** trên Bàn tin tức / thư viện. Khi tạo đề, có thể đổi hướng cho riêng đề đó. Consulting có khung vấn đề, issue tree, giả thuyết, định lượng, lựa chọn và lộ trình. Copywriting có brief đối tượng, mục tiêu, kênh, giọng điệu, hook và CTA. Theo mẫu hoạt động không cần AI; AI tạo đề/phản biện cần số dư API. Các đề mới lưu track và brief tại thời điểm tạo, khung viết và rubric tương ứng. Bài cũ không bị sửa; bài chưa có track được hiển thị trong Consulting. Thư viện case và bài viết lọc theo hướng, portfolio vẫn hiển thị toàn bộ bài đã duyệt. Đây là bài luyện tập; không giả định khách hàng đã giao hoặc duyệt brief.

### Đọc báo và thao tác bản đồ

Nhấn tiêu đề tin để mở link nguồn trong tab mới (Google News có thể chuyển tiếp sang báo). Nút **Hồ sơ nguồn** mở bản tóm tắt và danh sách nguồn trong Studio. Bản đồ hỗ trợ kéo từng nút, kéo nền, cuộn để thu/phóng, nút +/− và **Đặt lại bố cục**. Khi nút được focus, phím mũi tên di chuyển nút; khi nền bản đồ được focus, phím mũi tên di chuyển vùng nhìn. Vị trí được giữ khi đổi trang trong phiên hiện tại; tải lại trang sẽ trở về bố cục ban đầu. Việc kéo chỉ đổi vị trí hiển thị, không tạo hoặc xác nhận quan hệ giữa các tin.

### Tìm tin mới theo từ khóa

Trên Bàn tin tức, mở **Tìm thêm tin từ Internet**, nhập từ khóa trong mục **Tìm tin mới theo từ khóa**, chọn 24 giờ/7 ngày/30 ngày rồi bấm **Tìm & lưu tin mới**. Backend đọc Google News RSS tiếng Việt và tiếng Anh, tìm cụm từ có dấu ngoặc kép, chỉ giữ bài có đủ từ khóa trong tiêu đề/mô tả (không phân biệt dấu và chữ hoa). Kết quả lọc thời gian, chống trùng URL, sắp mới nhất trước rồi giới hạn 80 bài. Bài chỉ nhắc từ khóa trong toàn văn có thể bị loại; không đảm bảo toàn bộ tin mới nhất trên web đều có trong feed. Kết quả được lưu để tạo case và bài phân tích. Google News RSS là nguồn tổng hợp bên ngoài, có thể thay đổi hoặc ngừng hoạt động; không đảm bảo bao phủ toàn bộ báo chí. Liên kết có thể là link chuyển tiếp Google News. Chỉ lấy tiêu đề, mô tả và link, không tải toàn văn. Ô tìm kiếm cũ chỉ lọc thư viện đã lưu.

API: `POST /api/search-news` với `{ "query": "ngân hàng Việt Nam", "days": 7 }`, trả job HTTP 202; đọc kết quả bằng `GET /api/jobs/{id}`. Không gọi AI và không cần API key tìm kiếm.

## Chuyển sang Supabase

1. Tạo một project mới hoặc chọn project dành riêng cho hệ thống này.
2. Chạy `supabase/schema.sql` trong SQL Editor.
3. Đặt `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` trong `.env`, khởi động lại server.
4. Đặt `DATABASE_BACKEND=auto` và khởi động lại để sử dụng Supabase khi cả hai biến tồn tại. `DATABASE_BACKEND=sqlite` giữ dữ liệu local dù đã điền key. Dữ liệu SQLite cũ **không tự chuyển**; giữ bản sao trước khi đổi. Schema MVP dùng bản ghi JSON theo loại; chưa tối ưu cho kho dữ liệu lớn.

RLS bật và quyền anon/authenticated bị thu hồi trên bảng nghiên cứu. Service-role chỉ ở backend. Không dùng key service-role trong frontend hoặc portfolio công khai. Supabase adapter và migration đã được chuẩn bị nhưng chưa chạy trên project thật.

## API

Nếu có token, mọi `/api/*` yêu cầu `Authorization: Bearer ...`. Browser lưu token trong sessionStorage, không lưu OpenAI key.

| Method | Endpoint | Kết quả |
|---|---|---|
| GET | `/api/health`, `/api/state` | Trạng thái và dữ liệu dashboard |
| GET | `/api/events?q=&topic=&from=&to=` | Danh sách sự kiện |
| GET | `/api/events/{id}`, `/api/events/{id}/graph` | Hồ sơ nguồn và graph |
| POST | `/api/ingest` | 202 + job id |
| GET | `/api/jobs/{id}` | pending/running/succeeded/failed |
| POST | `/api/cases` | `{event_id,mode,track,brief}` → 202 + job id |
| POST | `/api/analyses` | `{case_id}` → bản nháp |
| PATCH | `/api/analyses/{id}` | `{title,body,revision}` → revision mới |
| POST | `/api/analyses/{id}/review` | 202 + job id, cần AI key |
| GET | `/api/analyses/{id}/pdf` | PDF có tiếng Việt |
| POST | `/api/analyses/{id}/publish` | `{confirm:true,revision}` |
| POST | `/api/relationships` | `{from,to,label,status,reason,evidence_ids}` |
| PATCH | `/api/profile`, `/api/sources/{id}` | Hồ sơ học tập / bật tắt nguồn |
| GET | `/api/export`, `/api/portfolio` | Backup / bài đã xuất bản |

Webhook portfolio nhận `{id,title,body,revision,sources,cutoff_at}`. Không có endpoint nhận mặc định trên website portfolio hiện tại; cần xây endpoint đó hoặc tích hợp CMS trước khi cấu hình. Thất bại webhook không đánh dấu bài đã xuất bản.

## Kiểm tra

```powershell
npm run check
npm test
npm run format:check
```

Test chạy database in-memory và server loopback, không gọi AI trả phí. Kiểm tra RSS/Atom, dữ liệu case bất biến, chống ghi đè, AI thiếu cấu hình, PDF Unicode, xuất bản có duyệt, escape nội dung và yêu cầu bằng chứng quan hệ.

## Phạm vi tiếp theo

Tích hợp OpenAI thật, chạy n8n và Supabase khi có tài khoản, gom sự kiện theo ngữ nghĩa có đánh giá chất lượng, thêm nguồn đáng tin cậy, endpoint CMS portfolio thật, xác thực theo người dùng và tìm kiếm/pagination cho dữ liệu lớn. Không coi bản local hiện tại là dịch vụ multi-user sẵn sàng public.

## Bản tối ưu local ngày 22/10/2026

- Menu Case & brief / Bài viết luôn mở thư viện; nút Tiếp tục viết mở đúng bài và hướng làm việc.
- Tìm Internet và tổng quan được thu gọn; thẻ tin hiển thị tên nguồn. Dòng thời gian tải thêm từng 20 tin.
- Ctrl/Command+S lưu bản nháp; bản xem trước hiển thị heading và escape HTML. Nội dung chưa lưu được giữ trong sessionStorage để khôi phục khi mở lại bài trong cùng phiên trình duyệt. Đây không phải bản sao lưu lâu dài.
- API client có timeout, thông báo lỗi mạng và thay token hết hạn một lần; render phản hồi cũ không ghi đè trang mới.
- Hàng đợi trong một tiến trình giữ thao tác crawl/search không ghi đè liên kết; mở bản nháp đồng thời dùng lại cùng bản. SQLite có index và busy timeout. Hàng đợi này không thay thế điều phối nhiều server.
- Dashboard chỉ gửi 30 nhật ký gần nhất dạng rút gọn. API job và JSON export vẫn giữ kết quả đầy đủ.
- `npm run check` kiểm tra cú pháp tất cả module; `npm run format` định dạng; `npm run format:check` kiểm tra định dạng. API/UI helpers tách ở dist/api.js, dist/ui-utils.js; graph ở dist/graph.js.
- Đã kiểm tra tìm Deloitte thật, menu thư viện, consulting/copywriting, xem trước và thu/phóng graph; kiểm tra viewport desktop/mobile. Chưa xác thực AI trả phí, Supabase và n8n trong đợt này. Không thay hai bộ tiêu chuẩn nội dung đang chờ bàn tiếp.
## Hệ sinh thái và lịch sử 5 năm (27/10/2026)

- Mở **Tìm thêm tin từ Internet**, nhập tên công ty và chọn **5 năm gần nhất**. Backend chia 5 cửa sổ theo năm, tìm Việt/Anh; giữ tối đa 40 bài phù hợp mỗi cửa sổ/ngôn ngữ (tối đa 400 bài tổng) để tin mới không chiếm hết kết quả cũ. RSS không bảo đảm đầy đủ lịch sử; metadata có thể thiếu. Tin crawl cũ không tự được phân loại vào hồ sơ.
- Trên thẻ tin nhấn **Thêm vào hệ sinh thái** → chọn hồ sơ đã có hoặc hồ sơ mới, đặt tên. Một tin có thể thuộc nhiều hồ sơ; thêm lại không tạo trùng.
- Menu **Hệ sinh thái** → mở công ty. Lọc ngày từ/đến (UTC), từ khóa; nút **Tháng trước** là tháng dương lịch trước, **Năm trước** là năm dương lịch trước. Chọn ngày cụ thể để so thời điểm bất kỳ. Ngày hiển thị trên tin là ngày đăng.
- **Thêm liên kết / Sửa liên kết**: chọn hai tin, tên quan hệ, trạng thái và giải thích/bằng chứng. Graph hiển thị liên kết thủ công của riêng hồ sơ; kéo nút không thay nội dung quan hệ. Graph tối đa 60 tin mới nhất trong bộ lọc, dòng thời gian có tải thêm.
- **Bỏ khỏi hồ sơ** gỡ tư cách thành viên và liên kết liên quan trong hồ sơ đó, giữ nguyên tin gốc và các hồ sơ khác. **Xóa liên kết** không xóa tin. Hai thao tác này hỏi xác nhận trong UI.
- SQLite dùng cấu trúc record sẵn có, không cần migration. Nếu dùng Supabase đã tạo bảng trước đây, chạy `supabase/002_ecosystems.sql` trên đúng project trước khi dùng. Không tự chuyển dữ liệu local lên Supabase.
- Backup JSON `/api/export` bao gồm records.ecosystem. API mới: POST `/api/ecosystems` ({name,event_id?}); GET/PATCH `/api/ecosystems/:id`; POST `/api/ecosystems/:id/members` ({event_id}); DELETE `/api/ecosystems/:id/members/:eventId`; POST/PATCH/DELETE `/api/ecosystems/:id/links[/:linkId]` ({from,to,label,status,reason}). Mọi API dùng cơ chế token hiện có.
- Các liên kết có nhãn “đã kiểm tra” vẫn là đánh giá của người dùng, không phải xác minh độc lập. Bộ tiêu chuẩn chọn tin/ra đề chưa được thay đổi.

## Nguồn tin đa ngôn ngữ và dịch khi bôi đen

- RSS: Việt (VnExpress), Anh (BBC), Trung (RTHK 財經), Đức (Tagesschau Wirtschaft), Pháp (Le Monde Économie), Tây Ban Nha (EL PAÍS Economía). Bật/tắt từng báo trong Nguồn & thiết lập.
- Trong **Tìm thêm tin từ Internet**, chọn **Nguồn tìm kiếm** cạnh từ khóa: Việt + Anh, tất cả 6 ngôn ngữ, hoặc từng ngôn ngữ. Bộ chọn này điều khiển vùng/ngôn ngữ của Google News; từ khóa không tự dịch. Với tiếng Trung có thể dùng 黑石 thay cho Blackstone. Kết quả vẫn kiểm tra từ khóa và ngày đăng. Đây không phải bộ máy tìm toàn bộ kho báo chí.
- **Nguồn tin** cạnh ô lọc thư viện chỉ lọc các tin đã lưu theo ngôn ngữ. Bài cũ chưa có metadata ngôn ngữ có thể chỉ xuất hiện khi chọn Tất cả; tìm lại bài sẽ bổ sung metadata.
- Bôi đen từ/đoạn ngắn trong thẻ tin hoặc hồ sơ nguồn để dịch sang tiếng Anh. Hộp dịch cho đổi ngôn ngữ gốc khi cần. Hỗ trợ kéo chuột và Shift + phím điều hướng. Không áp dụng trong trang báo gốc mở ở tab khác.
- Dịch dùng GET API MyMemory (không cần API key, không dùng tín dụng OpenAI). Chỉ đoạn được chọn được gửi tới dịch vụ; tối đa 500 byte UTF-8, hạn mức miễn phí của nhà cung cấp có thể thay đổi. Bản dịch được cache trong RAM tối đa 300 đoạn/24 giờ, không ghi thành bản dịch bài báo. API báo lỗi rõ ràng khi hết hạn mức hoặc mất kết nối. Máy chủ cần Internet.
- API: POST /api/search-news với {"query":"Blackstone","days":7,"languages":["de","fr"]}; POST /api/translate với {"text":"Wirtschaft","source":"de"}. Giữ cơ chế STUDIO_API_TOKEN hiện có khi được cấu hình.
- Tham khảo dịch vụ: https://mymemory.translated.net/doc/spec.php . Không có thay đổi .env hoặc migration SQL bắt buộc cho các trường metadata này.

## Landing page thử nghiệm — Obsidian & Lime

Mở /landing.html để xem trang giới thiệu theo mẫu nền obsidian, điểm nhấn #ccff00, glass blur 16px và bố cục bento. Trang sử dụng font Space Grotesk và JetBrains Mono lưu trong dist/fonts, kèm giấy phép OFL. Các nút mở trực tiếp chức năng đang có tại /#events, /#ecosystems, /#cases, /#analyses, /#portfolio và /#settings. Sơ đồ và thẻ tin trên landing là minh họa, không phải dữ liệu cập nhật trực tiếp. Trang không gọi AI hoặc gửi dữ liệu ra ngoài. Có liên kết xem bản thử ở footer ứng dụng; trang gốc / vẫn là workspace.

## Theme workspace — Obsidian & Lime

Workspace mặc định dùng nền obsidian, accent lime #ccff00, font local và các bề mặt kính blur 16px. Theme nằm riêng trong dist/workspace-theme.css; dist/theme.js bật/tắt stylesheet qua nút ◐ trên topbar. Chọn giao diện sáng để đối chiếu với bản cũ, chọn Obsidian & Lime để quay lại. Lựa chọn được lưu bằng localStorage workspace-theme (classic / obsidian); nếu trình duyệt chặn lưu trữ, nút vẫn hoạt động trong trang hiện tại. Theme áp dụng cho thẻ tin, form, nguồn, case, editor, graph và popup dịch, không đổi dữ liệu hay API. Landing page dùng thiết kế riêng và không chịu ảnh hưởng của nút này.

## Hiệu ứng thẻ — MagicBento

Hiệu ứng trong dist/card-effects.js và dist/card-effects.css áp dụng trang trí lên các thẻ hiện có (tin, case, portfolio, thống kê, hướng làm việc và panel). Bổ sung spotlight theo chuột, viền sáng, 12 hạt trên thẻ đang hover, nghiêng tối đa khoảng 1 độ, dịch chuyển tối đa 1.5px và ripple khi bấm; không đổi lưới, nội dung hoặc chức năng. Màu lime theo theme tối, xanh lá theo theme sáng. Sử dụng DOM/CSS và requestAnimationFrame, không thêm React/GSAP vào ứng dụng hiện tại.

Overlay không nhận pointer events, không đọc được bởi trình đọc màn hình và không nằm trong thứ tự bàn phím. Các thẻ chứa form hoặc graph không nghiêng; tạm dừng nghiêng khi bôi đen, cuộn hoặc thao tác điều khiển. Hover chỉ chạy khi dùng chuột phù hợp, dọn hạt khi rời thẻ/đổi trang. Tôn trọng prefers-reduced-motion. Các thẻ mới sau render được gắn hiệu ứng qua enhanceCards.

## Hiệu ứng thanh tìm kiếm, nút và điều hướng

- Radiant: viền conic gradient xoay 5 giây cho ô lọc thư viện, tìm tin Internet và lọc hệ sinh thái. Tăng glow khi focus/hover; giữ giá trị, label, Enter và disabled hiện có. Trình duyệt không hỗ trợ @property hiển thị gradient tĩnh.
- Cursor glow: gradient/viền sáng dùng biến --glow-x và --glow-y theo con trỏ trên các nút đang có; không thêm nút mic, đính kèm hoặc hành động mới.
- Rising pill: nền ellipse dâng lên trên mục sidebar, tab chủ đề và chọn hướng làm việc. Giữ cấu trúc menu và trạng thái active; có cùng phản hồi khi focus bàn phím. Giữ nhãn đầy đủ khi thanh điều hướng cuộn ngang trên màn hình nhỏ.
- Mã nằm riêng trong dist/interaction-effects.css và dist/interaction-effects.js, gắn lại sau render. Không thêm React/GSAP, không đổi dữ liệu hoặc API. Hỗ trợ theme sáng/tối, prefers-reduced-motion, forced-colors và bỏ hover glow trên thiết bị chỉ cảm ứng.

## Ngôn ngữ giao diện Việt / English

Nút VI/EN (biểu tượng 文) trên topbar chuyển ngôn ngữ giao diện và ghi nhớ bằng localStorage studio-ui-language. Đây là thiết lập giao diện, độc lập với ngôn ngữ nguồn báo và ngôn ngữ tạo case trong hồ sơ học tập. Từ điển UI nằm trong dist/ui-messages.js; dist/ui-language.js cập nhật nhãn, placeholder, aria-label và các thông báo UI được khai báo sau mỗi lần render. Nội dung báo, tiêu đề/nội dung bản nháp, nội dung case và hồ sơ công ty được giữ nguyên. Việc chuyển ngôn ngữ không gửi tài liệu tới dịch vụ dịch, không gọi AI, không tải lại trang và không ghi dữ liệu vào backend.

Các giá trị biểu mẫu và option được giữ nguyên khi chỉ đổi nhãn hiển thị, tránh đổi logic lọc/lưu hồ sơ. Giao diện thay đổi cả html lang và định dạng ngày cho các lần render tiếp theo. Chuỗi mới cần bổ sung vào từ điển; thông báo từ nhà cung cấp hoặc nội dung phân tích do người dùng/AI tạo không được tự động dịch.


## Migrations to run

Sau khi đã áp dụng các migration 003–008, chạy toàn bộ
[`supabase/009_news_retention.sql`](supabase/009_news_retention.sql) trong Supabase
**SQL Editor → Database**. Không sửa hoặc chạy lại migration cũ chỉ vì cập nhật này.
009 có thể chạy lại: tạo index, thay thế RPC `news_cleanup()` với `security definer`,
`search_path=''`, chỉ cấp EXECUTE cho `service_role`, và cập nhật job cùng tên.

Job `system01-news-retention` chạy hằng ngày 20:15 UTC, tức 03:15 hôm sau ở Việt Nam.
Nó xóa lượt gửi đã kết thúc (`sent`, `failed`, `uncertain`) quá 30 ngày, Telegram update
quá 7 ngày và yêu cầu bot `done`/`failed` quá 30 ngày. Giữ các hàng đợi còn hoạt động.
SQLite dùng cùng quy tắc vào cuối chu kỳ, tối đa một lần mỗi ngày. Lịch sử chống trùng
chỉ đọc trong khoảng `freshness_hours + 24` giờ; khóa duy nhất vẫn ngăn chèn trùng URL.

Kiểm tra trong **Integrations → Cron** hoặc chạy truy vấn chỉ đọc sau:

```sql
select jobname, schedule, active
from cron.job
where jobname in ('system01-personal-news', 'system01-news-retention');
```

`system01-personal-news` phải active với lịch `0 * * * *`; job retention cũng phải active.
Sau khi đưa mã lên Vercel, kiểm tra log `/api/cron` và `deferred` để biết còn tài khoản
chờ hay không. Giới hạn 10 lượt gửi/chu kỳ vẫn áp dụng; tải lớn cần nâng ngân sách worker.

## Verification status

Đợt kiểm tra 14/12/2026:

- Trước sửa: 41/41 test đạt, cú pháp đạt; format báo 3 file. Sau sửa chạy lại bộ test,
  **52/52 test đạt**, kiểm tra cú pháp 57 file, Prettier và build frontend đều đạt.
- Có kiểm thử lịch 25 chu kỳ với độ trễ thu thập 70–130 giây; lịch 1/6/24 giờ,
  fallback Telegram bị treo, 225 tài khoản, phân trang Supabase giả lập, giữ/xóa lịch sử,
  bootstrap tài khoản mới và request sai Origin/Host/URI. Test không gửi Telegram thật.
- Migration 009 đã chạy hai lần trong PostgreSQL nhúng PGlite: kiểm tra quyền EXECUTE,
  search_path, xóa đúng trạng thái và giữ hàng đang chờ. `cron.schedule` được giả lập;
  chưa chạy migration hay extension pg_cron trên Supabase production trong đợt này.
- Chrome headless: lựa chọn lịch chỉ còn 60/360/1440 phút, mặc định 60; viewport
  1280 và 390 px không tràn ngang hoặc lỗi JavaScript.
- Hai file `workflows/*.json` parse hợp lệ; chạy `scripts/build-workflows.mjs` tái tạo
  giống hệt từng byte. Chưa import/chạy workflow trong n8n thật.
- Không tìm thấy Docker CLI trên máy, nên chưa chạy `docker compose build` hay container.
  n8n đã ghim version trong `compose.yaml`; chưa kiểm chứng runtime phiên bản đó.
- Không gọi OpenAI trả phí. `.env` không được đọc/sửa; các giá trị env trong
  `vercel.json` và migration 002–008 được giữ nguyên. Chưa deploy thay đổi này.
