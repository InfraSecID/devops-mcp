resource "aws_s3_bucket" "logs" {
  bucket = "acme-logs-fixture"
  acl    = "public-read"
}

resource "aws_s3_bucket" "private" {
  bucket = "acme-private-fixture"
  acl    = "private"
}
