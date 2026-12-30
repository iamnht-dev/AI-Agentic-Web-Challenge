# Trình bày NoKey trong CV và phỏng vấn

NoKey có giá trị ở bài toán tích hợp model chạy trong trình duyệt vào một agent runtime
có sẵn, thiết kế luồng gọi công cụ có giới hạn và đo chất lượng bằng dữ liệu thực nghiệm.
Hiện đây là prototype nghiên cứu và kỹ thuật tích hợp; chưa phải trợ lý đáng tin cậy cho
giao dịch thực tế. Không nên mô tả nó là hệ thống hiểu mọi website hoặc luôn trả lời đúng.

## Mẫu mô tả CV bằng tiếng Anh

**NoKey — Browser-local AI router for agentic websites**

- Built a WebGPU/WebLLM inference adapter for an existing agentic-web runtime, enabling
  local model use without a provider API key.
- Implemented structured tool calling, deterministic record lookup, bounded retries,
  duplicate-call guards, and user-confirmed simulated ordering.
- Developed automated contract tests and a browser evaluation harness across four sites
  and four languages; published measured failures and hardware constraints.

Chỉ giữ các ý mà bạn có thể mở code và giải thích được. Bổ sung link repository, demo và
báo cáo thật sau khi kiểm tra phiên bản đã xuất bản. Không lấy số test làm độ chính xác của
AI; không dùng kết quả của commit cũ làm kết quả của phiên bản hiện tại.

## Chuẩn bị buổi phỏng vấn

Bạn nên tự giải thích được đường đi từ câu hỏi đến model, lời gọi công cụ và kết quả;
vì sao dùng grammar vẫn có thể sai; vì sao kiểm tra tiền không phát hiện mọi lỗi ngữ nghĩa;
và cách ngăn model lặp một thao tác ghi. Nêu rõ phần bạn xây dựng và phần kế thừa:
agentic-web cung cấp runtime, WebLLM cung cấp inference, Qwen cung cấp model.

Demo nên cho thấy một quy trình nhỏ từ đầu đến cuối, phần giỏ hàng được cập nhật và hộp
xác nhận, cùng một giới hạn đã biết. Luyện demo trên đúng máy sẽ dùng. Nếu model thất bại,
giải thích nguyên nhân và bằng chứng; không cắt ghép để tạo cảm giác hệ thống luôn đúng.

Khi được hỏi về công cụ AI hỗ trợ phát triển, mô tả trung thực cách bạn dùng chúng và cách
bạn kiểm tra kết quả. Điểm mạnh cần chứng minh là bạn hiểu, đo được và bảo trì được hệ thống.
