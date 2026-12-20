from django.db import migrations, models


def verify_login_tables(apps, schema_editor):
    # CREATE IF NOT EXISTS also succeeds for an incompatible existing table.
    # Leave such tables intact and report the mismatch before recording 0002.
    connection = schema_editor.connection
    with connection.cursor() as cursor:
        for name in ('LoginAlert', 'LoginAttempt'):
            model = apps.get_model('core', name)
            table = model._meta.db_table
            description = connection.introspection.get_table_description(cursor, table)
            columns = {column.name for column in description}
            expected = {field.column for field in model._meta.local_fields}
            primary_key = connection.introspection.get_primary_key_column(cursor, table)
            if expected - columns or primary_key != model._meta.pk.column:
                raise RuntimeError(f'{table} has incompatible columns or primary key. '
                                   'Inspect its schema before retrying migration 0002.')


class Migration(migrations.Migration):
    dependencies = [('core', '0001_existing_schema')]

    login_models = [
        migrations.CreateModel(
            name='LoginAlert',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('realm', models.CharField(max_length=32)),
                ('account_id', models.BigIntegerField(null=True)),
                ('ip_address', models.GenericIPAddressField(null=True)),
                ('created_at', models.DateTimeField(auto_now_add=True, db_index=True)),
            ],
            options={
                'db_table': 'login_alerts',
            },
        ),
        migrations.CreateModel(
            name='LoginAttempt',
            fields=[
                ('account_key', models.CharField(max_length=64, primary_key=True, serialize=False)),
                ('failures', models.PositiveIntegerField(default=0)),
                ('blocked_until', models.DateTimeField(null=True)),
                ('updated_at', models.DateTimeField(auto_now=True, db_index=True)),
            ],
            options={
                'db_table': 'login_attempts',
            },
        ),
    ]

    operations = [
        migrations.RunSQL(
            state_operations=login_models,
            sql=[
                """CREATE TABLE IF NOT EXISTS login_alerts (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  realm VARCHAR(32) NOT NULL,
  account_id BIGINT NULL,
  ip_address VARCHAR(39) NULL,
  created_at DATETIME(6) NOT NULL,
  INDEX login_alerts_created (created_at)
) ENGINE=InnoDB""",
                """CREATE TABLE IF NOT EXISTS login_attempts (
  account_key CHAR(64) CHARACTER SET ascii PRIMARY KEY,
  failures INT UNSIGNED NOT NULL,
  blocked_until DATETIME(6) NULL,
  updated_at DATETIME(6) NOT NULL,
  INDEX login_attempts_updated (updated_at)
) ENGINE=InnoDB""",
            ],
        ),
        migrations.RunPython(verify_login_tables),
    ]
