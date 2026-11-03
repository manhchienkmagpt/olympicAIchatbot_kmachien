# Olympic AI Chatbot

Chatbot đa phiên dùng **assistant-ui + Next.js + MongoDB**, gọi **Gemini 3.8 Flash · Low** qua **Antigravity CLI (agy) 1.4.12**. Model và effort được cố định ở server.

## Chạy toàn bộ bằng Docker

Yêu cầu Docker Desktop với Linux containers và tài khoản Google có quyền dùng model.

1. Build image (hỗ trợ amd64 và arm64, kiểm tra SHA-512 của agy):

   ```bash
   docker compose build app
   ```

2. Đăng nhập Google một lần bằng agy **trong container**:

   ```bash
   docker compose run --rm --no-deps app agy
   ```

   Chọn Google OAuth, mở URL hiển thị bằng trình duyệt trên máy của bạn, rồi dán mã xác nhận vào terminal nếu được yêu cầu. Hoàn tất điều khoản và bước thiết lập của CLI, sau đó thoát bằng `/quit`. Phiên đăng nhập agy trên Windows không tự chuyển vào Linux container.

3. Kiểm tra model, thông tin đăng nhập đã lưu và một lượt trả lời trong container mới:

   ```bash
   docker compose run --rm --no-deps app node scripts/check-agy.mjs
   ```

   Chỉ tiếp tục khi lệnh báo `agy sẵn sàng: Gemini 3.8 Flash · Low`. Nếu model không có trong tài khoản, lệnh báo lỗi; ứng dụng không tự chọn model khác.

4. Khởi động:

   ```bash
   docker compose up -d
   ```

Mở [http://localhost:3000](http://localhost:3000). Compose tự cấu hình MongoDB; không cần tạo `.env` để chạy Docker.

Volume `mongodb_data` giữ lịch sử; `agy_home` giữ home của user chạy ứng dụng, gồm thông tin đăng nhập và trạng thái CLI. Thông tin xác thực không nằm trong image hoặc repository. `docker compose down` giữ cả hai volume; thêm `-v` sẽ xóa dữ liệu và phiên đăng nhập.

Đăng nhập lại khi CLI yêu cầu bằng lệnh ở bước 2, rồi chạy bước 3. Nếu CLI không nhớ đăng nhập sau khi tạo container mới, kiểm tra quyền ghi volume `/home/nextjs` và giữ nguyên volume này. Không chuyển sang cấu hình khóa để xử lý lỗi đăng nhập.

Để xác nhận sau khi khởi động lại:

```bash
docker compose restart app
docker compose exec app node scripts/check-agy.mjs
```

Sau đó mở lại cuộc trò chuyện và gửi thêm một tin nhắn. Đây là bước nghiệm thu đăng nhập lâu dài cho môi trường Docker đang sử dụng.

## Phát triển và kiểm thử

Cài Node.js 22.13 trở lên, agy 1.4.12 vào PATH và đăng nhập trên cùng máy chạy Next.js. Sao chép `.env.example` thành `.env` và cấu hình MongoDB. Với MongoDB bên ngoài ứng dụng, chạy:

```bash
npm ci
npm run dev
```

Compose không công khai cổng MongoDB ra host; dùng môi trường MongoDB riêng nếu chạy Next.js ngoài Docker.

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
docker compose config --quiet
```

Test dùng CLI giả, không cần đăng nhập hoặc gọi model thật. Kiểm tra vận hành thật dùng `scripts/check-agy.mjs` như trên và cần mạng cùng tài khoản đã đăng nhập.

## Cách hoạt động

- Mỗi lượt tạo một tiến trình agy riêng, gửi chỉ dẫn và lịch sử của đúng phiên từ MongoDB qua stdin. Server không tin lịch sử cũ do trình duyệt gửi lên và không dùng `--continue`.
- CLI chạy trong thư mục tạm riêng, với quyền công cụ đọc/ghi file, chạy lệnh, web và MCP bị từ chối. Chỉ nội dung trả lời được chuyển thành stream tương thích assistant-ui; thinking được lọc.
- Mỗi phiên có ngân sách tối đa **2.000 token hiển thị**. Câu hỏi và câu trả lời dùng cùng phép ước lượng bảo thủ. Không tính tổng usage của CLI vì bao gồm prompt hệ thống, thinking và overhead nội bộ. API cắt câu trả lời cuối ngay trong stream và chỉ lưu nội dung đã hiển thị. Lượt bị cắt sử dụng hết phần quota còn lại để đóng phiên ở **2.000/2.000**, kể cả phần làm tròn khi ký tự Unicode tiếp theo không vừa ngân sách. Đây là bộ đếm quota của ứng dụng, không phải số token thực do Gemini báo.
- Mỗi phiên chỉ có một lượt sinh đang chạy. Khi dừng hoặc quá 120 giây, server hủy nhóm tiến trình, lưu phần trả lời đã hiển thị và giải phóng khóa phiên.
- Giữ lịch sử và số token hiện có của phiên cũ. Lượt hỏi tiếp theo chuyển phiên sang agy với model cố định.
- Hỗ trợ tin nhắn văn bản, Markdown/GFM, sao chép code và xuất phiên thành `.md`.
- Lịch sử tách theo mã ẩn danh trong trình duyệt; mã này không phải cơ chế đăng nhập đa thiết bị.

Tham khảo: [agy headless và giao thức NDJSON](https://antigravity.google/docs/cli/headless/), [đăng nhập agy](https://antigravity.google/docs/install/).
