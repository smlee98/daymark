"""인증/사용자 Pydantic 스키마."""

from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, StringConstraints, field_validator, model_validator


def _nonblank(value: str) -> str:
    if not value.strip():
        raise ValueError("공백만 입력할 수 없습니다.")
    return value


LoginId = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$"), AfterValidator(str.lower)]
Password = Annotated[str, Field(min_length=12, max_length=128), AfterValidator(_nonblank)]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Code = Annotated[str, Field(min_length=1, max_length=128)]


class PasswordAccount(BaseModel):
    login_id: LoginId
    name: DisplayName
    password: Password


class SignupIn(PasswordAccount):
    invite_code: Code | None = None


class UpgradeIn(BaseModel):
    login_id: LoginId
    old_pin: str = Field(max_length=6)
    new_password: Password


class ChangePasswordIn(BaseModel):
    old_password: str = Field(max_length=128)
    new_password: Password


class VerifyEmailIn(BaseModel):
    code: Code


class ResetPasswordIn(BaseModel):
    code: Code
    new_password: Password


def _validate_pin(v: str) -> str:
    if not (len(v) == 6 and v.isdigit()):
        raise ValueError("PIN은 숫자 6자리여야 합니다")
    return v


class RegisterIn(BaseModel):
    name: DisplayName
    pin: str

    @field_validator("pin")
    @classmethod
    def _pin(cls, v: str) -> str:
        return _validate_pin(v)


class LoginIn(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    pin: str | None = Field(default=None, max_length=6)
    password: str | None = Field(default=None, max_length=128)

    @model_validator(mode="after")
    def one_credential(self):
        if (self.pin is None) == (self.password is None):
            raise ValueError("로그인 방법을 하나만 선택해 주세요.")
        return self


class ChangePinIn(BaseModel):
    old_pin: str = Field(max_length=6)
    new_pin: str

    @field_validator("new_pin")
    @classmethod
    def _np(cls, v: str) -> str:
        return _validate_pin(v)


class RecoverIn(BaseModel):
    name: DisplayName
    pin: str = Field(max_length=6)
    action: Literal["reveal", "rotate"] = "reveal"


class TokenOut(BaseModel):
    token: str
    display_name: str
    role: str


class LoginOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    display_name: str


class MeOut(BaseModel):
    id: str
    login_id: str | None
    email: str | None
    name: str
    display_name: str
    role: str
    status: str
