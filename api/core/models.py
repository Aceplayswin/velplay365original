from django.db import models


class LoginAttempt(models.Model):
    account_key = models.CharField(max_length=64, primary_key=True)
    failures = models.PositiveIntegerField(default=0)
    blocked_until = models.DateTimeField(null=True)
    updated_at = models.DateTimeField(auto_now=True, db_index=True)

    class Meta:
        db_table = 'login_attempts'


class LoginAlert(models.Model):
    realm = models.CharField(max_length=32)
    account_id = models.BigIntegerField(null=True)
    ip_address = models.GenericIPAddressField(null=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = 'login_alerts'


class User(models.Model):
    class Role(models.TextChoices):
        USER = 'user', 'User'
        ADMIN = 'admin', 'Admin'

    class AccountStatus(models.TextChoices):
        ACTIVE = 'active', 'Active'
        INACTIVE = 'inactive', 'Inactive'
        SUSPENDED = 'suspended', 'Suspended'
        BLOCKED = 'blocked', 'Blocked'

    id = models.BigAutoField(primary_key=True)
    # Login identity. Console accounts store an email here, so the column is
    # wider than a short handle. Players still sign in with a phone number.
    username = models.CharField(max_length=255, unique=True, null=True, blank=True)
    country_code = models.CharField(max_length=2, null=True, blank=True)
    phone = models.CharField(max_length=20, unique=True, null=True, blank=True)
    password_hash = models.CharField(max_length=255, null=True, blank=True)
    full_name = models.CharField(max_length=100, null=True, blank=True)
    state = models.CharField(max_length=60, null=True, blank=True)
    # IP captured at registration; the last-seen IP comes from login_history.log.
    signup_ip = models.CharField(max_length=45, null=True, blank=True)
    # NULL for self-registration, else the staff account that created the player.
    created_by = models.BigIntegerField(null=True, blank=True)
    role = models.CharField(
        max_length=20, choices=Role.choices, default=Role.USER, db_index=True
    )
    staff_group_id = models.BigIntegerField(null=True, blank=True)
    account_status = models.CharField(
        max_length=20, choices=AccountStatus.choices, default=AccountStatus.ACTIVE
    )
    last_login_at = models.DateTimeField(null=True, blank=True)
    # Id of the most recently issued login token. Every login overwrites this,
    # so a token from an earlier device stops verifying (see
    # core/middleware.py): only one device stays signed in at a time per
    # account, player or admin. An admin's also changes when their password
    # does, and is cleared when someone else changes it.
    active_session_id = models.CharField(max_length=64, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'users'

    @property
    def is_staff(self) -> bool:
        return self.role == self.Role.ADMIN


class UserSetting(models.Model):
    """Per-player profile, verification, and preferences (role=user only)."""

    class Gender(models.TextChoices):
        MALE = 'male', 'Male'
        FEMALE = 'female', 'Female'
        OTHER = 'other', 'Other'
        PREFER_NOT_TO_SAY = 'prefer_not_to_say', 'Prefer not to say'

    class RegistrationPath(models.TextChoices):
        DIRECT = 'direct', 'Direct'

    id = models.BigAutoField(primary_key=True)
    user = models.OneToOneField(User, on_delete=models.CASCADE, db_column='user_id')
    gender = models.CharField(
        max_length=20, choices=Gender.choices, null=True, blank=True
    )
    phone_verified = models.BooleanField(default=False)
    two_factor_enabled = models.BooleanField(default=False)
    two_factor_secret = models.CharField(max_length=255, null=True, blank=True)
    affiliate_id = models.BigIntegerField(null=True, blank=True)
    agent_id = models.BigIntegerField(null=True, blank=True)
    # Referral chain: this player's own shareable code + who referred them.
    referral_code = models.CharField(max_length=20, null=True, blank=True)
    referred_by = models.BigIntegerField(null=True, blank=True)
    fraud_score = models.IntegerField(default=0)
    # Tiers used by the Aging and Player Wise reports.
    risk_level = models.CharField(max_length=10, default='low')
    vip_level = models.IntegerField(default=0)
    is_demo = models.BooleanField(default=False)
    demo_expires_at = models.DateTimeField(null=True, blank=True)
    website_language = models.CharField(max_length=10, default='en')
    communication_language = models.CharField(max_length=10, default='en')
    currency = models.CharField(max_length=10, default='INR')
    registration_path = models.CharField(
        max_length=10, choices=RegistrationPath.choices, default=RegistrationPath.DIRECT
    )
    preferred_game_type = models.CharField(max_length=50, null=True, blank=True)
    typical_bet_range = models.CharField(max_length=20, null=True, blank=True)
    ai_voice_executive_id = models.CharField(max_length=50, null=True, blank=True)
    notifications_enabled = models.BooleanField(default=True)
    marketing_opt_in = models.BooleanField(default=False)
    settings = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'user_settings'


class Wallet(models.Model):
    id = models.BigAutoField(primary_key=True)
    user = models.OneToOneField(User, on_delete=models.CASCADE, db_column='user_id')
    main_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # Casino promotional money. The sportsbook has its own bucket below so
    # neither product can spend the other's promotional balance — the agent
    # panel prints the two side by side in its player-stats row.
    bonus_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    sports_bonus_balance = models.DecimalField(
        max_digits=18, decimal_places=2, default=0
    )
    exposure_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    locked_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # Outstanding wagering requirement (legacy tbl_requiredplay_balance). Must be
    # cleared by net gameplay before the user can withdraw. Updated by game
    # callback settlement; see core/game_services.py.
    wagering_balance = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    currency = models.CharField(max_length=10, default='INR')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'wallets'


class Transaction(models.Model):
    class TxType(models.TextChoices):
        DEPOSIT = 'deposit', 'Deposit'
        WITHDRAWAL = 'withdrawal', 'Withdrawal'
        BONUS_CREDIT = 'bonus_credit', 'Bonus Credit'
        BET_SETTLEMENT = 'bet_settlement', 'Bet Settlement'
        REFUND = 'refund', 'Refund'
        ADJUSTMENT = 'adjustment', 'Adjustment'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending'
        PROCESSING = 'processing', 'Processing'
        COMPLETED = 'completed', 'Completed'
        FAILED = 'failed', 'Failed'
        REJECTED = 'rejected', 'Rejected'
        CANCELLED = 'cancelled', 'Cancelled'

    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, db_column='user_id')
    type = models.CharField(max_length=20, choices=TxType.choices)
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    currency = models.CharField(max_length=10, default='INR')
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    payment_method = models.CharField(max_length=50, null=True, blank=True)
    # The PSP that handled the payment, its own id for it, and any decline text.
    provider_id = models.BigIntegerField(null=True, blank=True)
    provider_payment_id = models.CharField(max_length=120, null=True, blank=True)
    error_message = models.CharField(max_length=500, null=True, blank=True)
    reference_number = models.CharField(max_length=255, null=True, blank=True)
    # Screenshot the player uploaded as proof of a manual payment. Reviewed by
    # an admin before the deposit is confirmed and credited.
    payment_proof_url = models.CharField(max_length=500, null=True, blank=True)
    notes = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'transactions'


class ManualWalletAdjustment(models.Model):
    """Who made a manual wallet adjustment, and what it did to the wallet.

    One row per manual add/deduct, written in the same database transaction as
    its ledger row (``transaction_id``). The ledger row says which wallet moved
    (see ``core.wallet_adjustments``); this row adds the admin responsible and
    the balance before and after, which reports and reconciliation need.

    Plain integer columns rather than ForeignKeys, like the affiliate ledger:
    the record must outlive a deleted staff account, and deleting a transaction
    or player must not make Django read a table an older database may lack.

    Created by ``python manage.py ensure_manual_wallet_adjustments``.
    Adjustments made before the table existed simply have no row.
    """

    class Source(models.TextChoices):
        CONSOLE = 'console', 'Admin console'
        SUPER_ADMIN = 'super_admin', 'Super Admin'

    id = models.BigAutoField(primary_key=True)
    transaction_id = models.BigIntegerField(unique=True)
    user_id = models.BigIntegerField()
    # real_money / bonus_money (core.wallet_adjustments.CATEGORIES).
    wallet = models.CharField(max_length=20)
    # Signed, as on the ledger row: a deduction is negative.
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    balance_before = models.DecimalField(max_digits=18, decimal_places=2)
    balance_after = models.DecimalField(max_digits=18, decimal_places=2)
    # users.id of the staff member, and their username at the time, so the
    # record still names them after the account is renamed or removed.
    admin_id = models.BigIntegerField(null=True, blank=True)
    admin_label = models.CharField(max_length=255, null=True, blank=True)
    source = models.CharField(max_length=20, choices=Source.choices,
                              default=Source.CONSOLE)
    ip_address = models.CharField(max_length=45, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'manual_wallet_adjustments'


class PlayerBankAccount(models.Model):
    """A bank account a player has saved for withdrawals.

    The withdraw page lists these so the player picks one instead of typing
    the details on every request (see ``core.bank_accounts``). A withdrawal
    copies the details into its own ``reference_number`` when it is raised, so
    editing or deleting an account later never changes a request already in
    the admin queue.

    ``user_id`` is a plain integer column, like ``ManualWalletAdjustment``: the
    table's own foreign key (ON DELETE CASCADE) removes the rows with the
    player, and deleting a player does not make Django read a table an older
    database may lack.

    Created by ``python manage.py ensure_player_bank_accounts``.
    """

    id = models.BigAutoField(primary_key=True)
    user_id = models.BigIntegerField()
    account_name = models.CharField(max_length=100)
    account_number = models.CharField(max_length=20)
    ifsc = models.CharField(max_length=11)
    bank_name = models.CharField(max_length=100)
    # Set each time a withdrawal is raised to this account; the withdraw page
    # pre-selects the most recently used one.
    last_used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'player_bank_accounts'


class WithdrawalStage(models.Model):
    id = models.BigAutoField(primary_key=True)
    transaction = models.ForeignKey(
        Transaction, on_delete=models.CASCADE, db_column='transaction_id'
    )
    stage = models.CharField(max_length=50)
    status = models.CharField(max_length=20, default='pending')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'withdrawal_stages'


class GameProvider(models.Model):
    """An aggregator/vendor. Credentials are optional per-provider overrides.

    Most providers ride the platform-wide aggregator account configured in
    ``settings.GAME_PROVIDER``. A provider that is integrated separately (a
    lottery vendor on its own agency account, a second aggregator, …) fills in
    the columns below; anything left blank falls back to the global env config.
    See ``services/game_provider.get_config``.
    """

    id = models.BigAutoField(primary_key=True)
    name = models.CharField(max_length=100)
    slug = models.SlugField(max_length=50, unique=True)
    logo_url = models.URLField(max_length=500, null=True, blank=True)
    is_active = models.BooleanField(default=True)
    # --- Per-provider aggregator credentials (all optional overrides) ---
    agency_uid = models.CharField(max_length=100, null=True, blank=True)
    aes_secret_key = models.CharField(max_length=128, null=True, blank=True)
    server_url = models.CharField(max_length=255, null=True, blank=True)
    launch_path = models.CharField(max_length=100, null=True, blank=True)
    player_prefix = models.CharField(max_length=40, null=True, blank=True)
    callback_path = models.CharField(max_length=100, null=True, blank=True)
    currency_code = models.CharField(max_length=10, null=True, blank=True)
    # Sports/lottery style vendors settle long after the stake is taken. Rounds
    # from these providers stay Pending in bet history until the result lands.
    delayed_settlement = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'game_providers'

    @property
    def has_custom_credentials(self) -> bool:
        return bool(self.agency_uid or self.aes_secret_key or self.server_url)


class GameCategory(models.Model):
    """A catalog vertical (Slots, Live Casino, Sports, …), managed in the admin.

    This replaces the fixed ``Game.Category`` enum: adding a vertical is now a
    row, not a schema change. The ``slug`` remains the wire contract — every API
    response still emits ``category`` as this slug string, so web themes,
    reports and exports that key on ``'sports'`` / ``'live_casino'`` are
    unaffected by the move to a foreign key.
    """

    id = models.BigAutoField(primary_key=True)
    name = models.CharField(max_length=80)
    slug = models.SlugField(max_length=50, unique=True)
    icon_url = models.URLField(max_length=500, null=True, blank=True)
    # Sports verticals are priced and reported on the sports side of every agent
    # report; delayed-settlement ones stay Pending until a result callback
    # lands. Both were hardcoded Python tuples before.
    is_sports = models.BooleanField(default=False)
    is_delayed_settlement = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    sort_order = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'game_categories'
        ordering = ['sort_order', 'name']

    def __str__(self) -> str:
        return self.name


class Game(models.Model):
    class Category(models.TextChoices):
        ALL_GAMES = 'all_games', 'All Games'
        SLOTS = 'slots', 'Slots'
        LIVE_CASINO = 'live_casino', 'Live Casino'
        SPORTS = 'sports', 'Sports'
        LOTTERY = 'lottery', 'Lottery'
        AI_GAMES = 'ai_games', 'AI Games'
        FANTASY = 'fantasy', 'Fantasy'
        VIRTUAL_SPORTS = 'virtual_sports', 'Virtual Sports'

    id = models.BigAutoField(primary_key=True)
    provider = models.ForeignKey(
        GameProvider, on_delete=models.SET_NULL, null=True, db_column='provider_id'
    )
    name = models.CharField(max_length=150)
    slug = models.SlugField(max_length=100, unique=True)
    # Source of truth for the game's vertical.
    category_ref = models.ForeignKey(
        GameCategory,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='games',
        db_column='category_id',
    )
    # Denormalized mirror of ``category_ref.slug``, kept in sync on every write
    # (see admin_services._resolve_category). Preserved because reports, CSV
    # exports and analytics read this column directly; it also keeps the value
    # readable when a category row is deleted.
    category = models.CharField(max_length=50)
    # External aggregator identifier (32-char hex UID). The launch + callback
    # flow keys on this; it maps aggregator events back to this catalog row.
    game_uid = models.CharField(max_length=64, null=True, blank=True, db_index=True)
    # Aggregator-side game type label (e.g. "Slot Game", "CasinoTable") kept for
    # catalog filtering/display alongside the normalized `category`.
    game_type = models.CharField(max_length=40, null=True, blank=True)
    thumbnail_url = models.URLField(max_length=500, null=True, blank=True)
    rtp = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    min_bet = models.DecimalField(max_digits=18, decimal_places=2, default=10)
    max_bet = models.DecimalField(max_digits=18, decimal_places=2, default=100000)
    is_featured = models.BooleanField(default=False)
    is_active_web = models.BooleanField(default=True)
    # Per-game launch toggle (independent of the global GAME_STATUS setting).
    is_active = models.BooleanField(default=True)
    is_provably_fair = models.BooleanField(default=False)
    sort_order = models.IntegerField(default=0)
    play_count = models.IntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'games'


class GameSession(models.Model):
    """One game-launch session per user+game. Tracks the issued launch URL and
    accumulates settlement totals from the aggregator's bet/win callbacks
    (replaces the legacy tblmatchplayed row-per-session behaviour)."""

    class Status(models.TextChoices):
        WAIT = 'wait', 'Wait'
        PROFIT = 'profit', 'Profit'
        LOSS = 'loss', 'Loss'

    id = models.BigAutoField(primary_key=True)
    # Public, opaque session reference returned to clients / used in order ids.
    session_uid = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, db_column='user_id')
    game = models.ForeignKey(
        Game, on_delete=models.SET_NULL, null=True, db_column='game_id'
    )
    # Denormalized aggregator UID + name so settlement can match by UID and
    # history stays readable even if the catalog row is later removed.
    game_uid = models.CharField(max_length=64, db_index=True)
    game_name = models.CharField(max_length=150)
    member_account = models.CharField(max_length=100, db_index=True)
    launch_url = models.TextField(null=True, blank=True)
    currency = models.CharField(max_length=10, default='INR')
    # Accumulated settlement totals across all rounds in this session.
    total_bet = models.DecimalField(max_digits=20, decimal_places=2, default=0)
    total_win = models.DecimalField(max_digits=20, decimal_places=2, default=0)
    profit_loss = models.DecimalField(max_digits=20, decimal_places=2, default=0)
    rounds_count = models.IntegerField(default=0)
    # Rounds staked but not yet resolved by the provider (sports/lottery). While
    # this is non-zero the session stays WAIT instead of showing a premature loss.
    pending_rounds = models.IntegerField(default=0)
    last_balance = models.DecimalField(
        max_digits=20, decimal_places=2, null=True, blank=True
    )
    status = models.CharField(
        max_length=15, choices=Status.choices, default=Status.WAIT
    )
    last_played_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'game_sessions'


class GameRound(models.Model):
    """A single settled bet/win event from the aggregator. The aggregator's
    `serial_number` is the idempotency key — a unique constraint makes duplicate
    callback delivery a no-op at the database level."""

    class SettleStatus(models.TextChoices):
        PENDING = 'pending', 'Pending'
        SETTLED = 'settled', 'Settled'

    id = models.BigAutoField(primary_key=True)
    session = models.ForeignKey(
        GameSession, on_delete=models.CASCADE, null=True, db_column='session_id'
    )
    user = models.ForeignKey(User, on_delete=models.CASCADE, db_column='user_id')
    game = models.ForeignKey(
        Game, on_delete=models.SET_NULL, null=True, db_column='game_id'
    )
    game_uid = models.CharField(max_length=64, db_index=True)
    # The game actually played. For a lobby launch (Ezugi/Microgaming) the
    # aggregator reports the specific table here, not the lobby the player
    # entered through, so history stays readable.
    game_name = models.CharField(max_length=150, null=True, blank=True)
    # Aggregator idempotency key (unique). Unique round id from the aggregator.
    # For a delayed-settlement bet this holds the *result* callback's number once
    # the payout lands, so a redelivery of either callback still collides here.
    serial_number = models.CharField(max_length=100, unique=True)
    # The stake callback's serial number, kept when the result callback's number
    # takes over `serial_number` above. Unique so a redelivered stake callback is
    # still rejected as a duplicate after its round has been settled.
    stake_serial = models.CharField(
        max_length=100, null=True, blank=True, unique=True
    )
    game_round = models.CharField(max_length=100, null=True, blank=True)
    # Stake-only rounds from a delayed-settlement provider stay PENDING until
    # the result callback arrives; they must not be shown as a loss meanwhile.
    settle_status = models.CharField(
        max_length=10, choices=SettleStatus.choices, default=SettleStatus.SETTLED,
        db_index=True,
    )
    settled_at = models.DateTimeField(null=True, blank=True)
    bet_amount = models.DecimalField(max_digits=20, decimal_places=2, default=0)
    win_amount = models.DecimalField(max_digits=20, decimal_places=2, default=0)
    balance_before = models.DecimalField(
        max_digits=20, decimal_places=2, null=True, blank=True
    )
    balance_after = models.DecimalField(
        max_digits=20, decimal_places=2, null=True, blank=True
    )
    currency = models.CharField(max_length=10, default='INR')
    provider_timestamp = models.CharField(max_length=50, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'game_rounds'


class GameCallbackLog(models.Model):
    """Compatibility shape and result constants for game_callbacks.log."""

    class Result(models.TextChoices):
        SETTLED = 'settled', 'Settled'
        DUPLICATE = 'duplicate', 'Duplicate'
        HEARTBEAT = 'heartbeat', 'Heartbeat'
        ERROR = 'error', 'Error'
        REJECTED = 'rejected', 'Rejected'

    id = models.BigAutoField(primary_key=True)
    serial_number = models.CharField(max_length=100, null=True, blank=True, db_index=True)
    member_account = models.CharField(max_length=100, null=True, blank=True)
    game_uid = models.CharField(max_length=64, null=True, blank=True)
    raw_payload = models.TextField(null=True, blank=True)
    decrypted_payload = models.JSONField(null=True, blank=True)
    result = models.CharField(max_length=20, choices=Result.choices)
    message = models.CharField(max_length=255, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'game_callback_logs'
        managed = False


class Bet(models.Model):
    class Status(models.TextChoices):
        OPEN = 'open', 'Open'
        WON = 'won', 'Won'
        LOST = 'lost', 'Lost'
        VOID = 'void', 'Void'
        CANCELLED = 'cancelled', 'Cancelled'
        CASHOUT = 'cashout', 'Cashout'

    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, db_column='user_id')
    game = models.ForeignKey(Game, on_delete=models.SET_NULL, null=True, db_column='game_id')
    bet_amount = models.DecimalField(max_digits=18, decimal_places=2)
    odds = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    payout = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'bets'


class Bonus(models.Model):
    """A fully controllable, money-based bonus campaign.

    Each ``bonus_type`` is a distinct engine wired to a money event — joining
    credits on registration, deposit matches a confirmed deposit, referral pays
    the referrer, game/cashback rebates net losses, manual is admin-pushed. All
    of them share the same value/limit/wagering controls below.
    """

    class Type(models.TextChoices):
        JOINING = 'joining', 'Joining / Welcome'
        DEPOSIT = 'deposit', 'Deposit match'
        REFERRAL = 'referral', 'Referral'
        GAME = 'game', 'Game / Play'
        CASHBACK = 'cashback', 'Cashback'
        NO_DEPOSIT = 'no_deposit', 'No deposit'
        FREE_SPINS = 'free_spins', 'Free spins'
        LOYALTY = 'loyalty', 'Loyalty'
        RELOAD = 'reload', 'Reload'
        MANUAL = 'manual', 'Manual grant'

    class ValueType(models.TextChoices):
        PERCENTAGE = 'percentage', 'Percentage'
        FIXED = 'fixed', 'Fixed'

    class CreditTarget(models.TextChoices):
        BONUS = 'bonus', 'Bonus balance'
        MAIN = 'main', 'Main balance'

    class Status(models.TextChoices):
        DRAFT = 'draft', 'Draft'
        ACTIVE = 'active', 'Active'
        PAUSED = 'paused', 'Paused'
        EXPIRED = 'expired', 'Expired'

    class ClaimMethod(models.TextChoices):
        AUTO = 'auto', 'Automatic'
        MANUAL = 'manual', 'Manual'
        CODE = 'code', 'Promo code'
        OPT_IN = 'opt_in', 'Opt in'

    class Scope(models.TextChoices):
        MASS = 'mass', 'All eligible players'
        TARGETED = 'targeted', 'Single account'

    class AffiliateRule(models.TextChoices):
        # The affiliates listed in bonus_excluded_affiliates are barred; an
        # empty list means every player, referred or not, can take the bonus.
        EXCLUDE = 'exclude', 'All except the selected affiliates'
        # Only players referred by one of the listed affiliates qualify.
        INCLUDE = 'include', 'Only the selected affiliates'

    id = models.BigAutoField(primary_key=True)
    name = models.CharField(max_length=100)
    display_title = models.CharField(max_length=150, null=True, blank=True)
    description = models.TextField(null=True, blank=True)
    bonus_type = models.CharField(max_length=20, choices=Type.choices)
    value_type = models.CharField(max_length=20, choices=ValueType.choices)
    value_amount = models.DecimalField(max_digits=18, decimal_places=2)
    # Reference Redemption tab: its own type/amount/ceiling, separate from the
    # value_type/value_amount pair above.
    redemption_type = models.CharField(max_length=40, null=True, blank=True)
    redemption_amount = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    max_redeemable_value = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    # Comma-separated payment method codes the qualifying deposit must have used.
    payment_methods = models.CharField(max_length=255, null=True, blank=True)
    # Which bonus wins when a player qualifies for several; 0 = accumulative.
    priority = models.IntegerField(default=0)
    min_deposit = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    # Deposit-sequence gates. None set = any deposit qualifies; setting several
    # makes the bonus fire on any of those ordinals.
    is_first_deposit = models.BooleanField(default=False)
    is_second_deposit = models.BooleanField(default=False)
    is_third_deposit = models.BooleanField(default=False)
    # "Exclude old players": when set, accounts registered before the cutoff
    # cannot take the bonus. new_player_days > 0 is a rolling window (older
    # than that many days at claim time); 0 pins the cutoff to the bonus's own
    # start (start_date, else created_at). See bonus_services.old_player_cutoff.
    is_new_player_only = models.BooleanField(default=False)
    new_player_days = models.IntegerField(default=7)
    max_bonus_cap = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    referrer_reward = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    wagering_multiplier = models.DecimalField(max_digits=5, decimal_places=2, default=35)
    credit_target = models.CharField(
        max_length=10, choices=CreditTarget.choices, default=CreditTarget.BONUS
    )
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    start_date = models.DateTimeField(null=True, blank=True)
    end_date = models.DateTimeField(null=True, blank=True)
    claim_method = models.CharField(
        max_length=10, choices=ClaimMethod.choices, default=ClaimMethod.AUTO
    )
    scope = models.CharField(max_length=10, choices=Scope.choices, default=Scope.MASS)
    target_user_id = models.BigIntegerField(null=True, blank=True)
    promo_code = models.CharField(max_length=40, null=True, blank=True)
    coupon_length = models.IntegerField(null=True, blank=True)
    # `status` is the lifecycle; these are the reference's visibility toggles.
    is_published = models.BooleanField(default=False)
    is_public = models.BooleanField(default=False)
    affiliate_id = models.BigIntegerField(null=True, blank=True)
    # How the bonus_excluded_affiliates list for this bonus is read. Added by
    # ``manage.py ensure_bonus_affiliate_rule``. See bonus_services._affiliate_error.
    affiliate_rule = models.CharField(
        max_length=10, choices=AffiliateRule.choices, default=AffiliateRule.EXCLUDE
    )
    parent_bonus_id = models.BigIntegerField(null=True, blank=True)
    comment = models.TextField(null=True, blank=True)
    per_user_limit = models.IntegerField(null=True, blank=True)
    total_budget = models.DecimalField(max_digits=18, decimal_places=2, null=True, blank=True)
    total_awarded = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    total_claims = models.IntegerField(default=0)
    bonus_validity_days = models.IntegerField(default=30)
    # Claim conditions. What the player must hold right now (balance) or must
    # have done *during the offer* (turnover, deposits) before the claim goes
    # through. NULL = no such requirement. Activity from before start_date (or
    # created_at when unscheduled) never counts, and nothing counts after
    # end_date — a player who hit the figure last week is not qualified by a
    # bonus created today. The web shows the offer with a disabled Claim button
    # until every condition is met; see bonus_services.claim_requirements.
    claim_min_balance = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    claim_min_wagering = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    claim_min_deposit_total = models.DecimalField(
        max_digits=18, decimal_places=2, null=True, blank=True
    )
    # Abuse tab: thresholds that block a redemption outright. NULL = no check.
    abuse_similarity_percent = models.IntegerField(null=True, blank=True)
    abuse_deposited_days = models.IntegerField(null=True, blank=True)
    abuse_played_days = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'bonuses'


class UserBonus(models.Model):
    """A bonus instance actually awarded to a player — the money-side ledger."""

    class Source(models.TextChoices):
        JOINING = 'joining', 'Joining'
        DEPOSIT = 'deposit', 'Deposit'
        REFERRAL = 'referral', 'Referral'
        GAME = 'game', 'Game'
        CASHBACK = 'cashback', 'Cashback'
        PROMO = 'promo', 'Promo code'
        MANUAL = 'manual', 'Manual'

    class Status(models.TextChoices):
        PENDING = 'pending', 'Pending — wagering in progress'
        ACTIVE = 'active', 'Active'
        COMPLETED = 'completed', 'Completed'
        EXPIRED = 'expired', 'Expired'
        FORFEITED = 'forfeited', 'Forfeited'

    class AwardMode(models.TextChoices):
        # Legacy: credited into bonus_balance at award time, burns down
        # wallet.wagering_balance. Only pre-existing rows carry this.
        LOCKED = 'locked', 'Locked balance (legacy)'
        # Current: owed but uncredited until wagering_completed hits the target.
        PENDING = 'pending', 'Pending reward'

    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, db_column='user_id')
    bonus = models.ForeignKey(
        Bonus, on_delete=models.SET_NULL, db_column='bonus_id', null=True, blank=True
    )
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    wagering_required = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    wagering_completed = models.DecimalField(max_digits=18, decimal_places=2, default=0)
    credit_target = models.CharField(max_length=10, default='bonus')
    award_mode = models.CharField(
        max_length=10, choices=AwardMode.choices, default=AwardMode.LOCKED
    )
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.MANUAL)
    transaction_id = models.BigIntegerField(null=True, blank=True)
    granted_by = models.BigIntegerField(null=True, blank=True)
    notes = models.CharField(max_length=255, null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    expires_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'user_bonuses'


class BonusProvider(models.Model):
    """A per-provider wagering multiplier override for one bonus.

    Risk balancing: a slot provider (high house edge) can clear at 15x while a
    live-casino provider (near coin-flip) demands 50x, so a player cannot grind
    the requirement cheaply on low-edge games. Absent a row for the provider a
    bet falls back to ``Bonus.wagering_multiplier``.
    """

    id = models.BigAutoField(primary_key=True)
    bonus = models.ForeignKey(
        Bonus, on_delete=models.CASCADE, db_column='bonus_id', related_name='provider_rules'
    )
    provider = models.ForeignKey(
        GameProvider, on_delete=models.CASCADE, db_column='provider_id'
    )
    wagering_multiplier = models.DecimalField(max_digits=6, decimal_places=2)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'bonus_providers'
        unique_together = (('bonus', 'provider'),)


class PlatformSetting(models.Model):
    id = models.BigAutoField(primary_key=True)
    setting_key = models.CharField(max_length=100, unique=True)
    setting_value = models.JSONField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'platform_settings'


# Card layouts the admin can pick for a home banner or a promotion poster:
#   poster       the image alone, full width (the original look)
#   image_left   split: image on the left; heading, description, button right
#   image_right  the same, mirrored
# Must match admin/src/components/admin/SplitLayoutFields.jsx and the theme5
# SplitBanner (web/src/themes/theme5/components/SplitBanner.jsx).
CARD_LAYOUTS = ('poster', 'image_left', 'image_right')


class Banner(models.Model):
    """Home-page hero carousel banner, managed by this product's own admin.
    ``layout`` / ``description`` / ``button_text``: see CARD_LAYOUTS."""

    id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=150, null=True, blank=True)
    image_url = models.CharField(max_length=500)
    link_url = models.CharField(max_length=500, null=True, blank=True)
    layout = models.CharField(max_length=20, default='poster')
    description = models.TextField(null=True, blank=True)
    button_text = models.CharField(max_length=60, null=True, blank=True)
    sort_order = models.IntegerField(default=0)
    status = models.CharField(max_length=20, default='draft')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'banners'


class PromotionPoster(models.Model):
    """Offer poster for the public /promotions page (image + optional link).
    Distinct from Bonus catalogue rows served at GET /promotions.
    ``layout`` / ``description`` / ``button_text``: see CARD_LAYOUTS."""

    id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=150, null=True, blank=True)
    image_url = models.CharField(max_length=500)
    link_url = models.CharField(max_length=500, null=True, blank=True)
    layout = models.CharField(max_length=20, default='poster')
    description = models.TextField(null=True, blank=True)
    button_text = models.CharField(max_length=60, null=True, blank=True)
    sort_order = models.IntegerField(default=0)
    status = models.CharField(max_length=20, default='draft')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'promotion_posters'


class Faq(models.Model):
    """Home-page FAQ entry, managed by this product's own admin. Only rows with
    status='active' are served to the public frontends, ordered by sort_order."""

    id = models.BigAutoField(primary_key=True)
    question = models.CharField(max_length=300)
    answer = models.TextField()
    sort_order = models.IntegerField(default=0)
    status = models.CharField(max_length=20, default='active')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'faqs'


class SuperAdminWebhookNonce(models.Model):
    """Replay protection for Super Admin's signed *write* requests.

    One row per ``(key_id, nonce)`` this product has accepted on a mutating
    webhook call (see ``core/webhook_views.py``). Reads skip it: replaying a read
    returns the same data. A write replayed inside the signature's 300-second
    window collides on the unique pair and is refused, so a captured "adjust
    balance" request cannot be sent twice. A table and not the cache for the
    reason replay protection generally needs: LocMemCache is per-process.
    """

    id = models.BigAutoField(primary_key=True)
    key_id = models.CharField(max_length=64)
    nonce = models.CharField(max_length=96)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'super_admin_webhook_nonces'
        unique_together = (('key_id', 'nonce'),)


# Affiliate program models live in their own module (a separate trust boundary,
# and ~18 models that would otherwise double this file). Re-exported here so
# `from core.models import Affiliate` keeps working alongside every other model.
# The import is last and one-directional: core/affiliate_models.py imports
# nothing from here, using lazy 'core.User' references instead.
from core.affiliate_models import *  # noqa: E402,F401,F403

# Agent panel models, on the same terms: their own trust boundary, their own
# module, re-exported here so `from core.models import Agent` keeps working.
from core.agent_models import *  # noqa: E402,F401,F403

# Affiliate managers, on the same terms.
from core.affiliate_manager_models import *  # noqa: E402,F401,F403

# Register the console models even when URL configuration checks are skipped.
from core import backoffice_models  # noqa: E402,F401
